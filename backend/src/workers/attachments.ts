import "dotenv/config";
import {Queue,Worker} from "bullmq";
import sharp from "sharp";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {mkdtemp,writeFile,readFile,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {prisma} from "../config/prisma";
import {logger} from "../config/logger";
import {captureExceptionWithContext,initSentry} from "../config/sentry";
import {redisConnection,verifiedBytes,putPrivate} from "../services/attachment-storage";
initSentry();
const worker=new Worker<{id:string;organisationId:string}>("attachments",async job=>{
 const {id,organisationId}=job.data;
 const a=await prisma.attachment.findFirst({where:{id,organisationId,state:"QUEUED"}});if(!a)return;
 const bytes=await verifiedBytes(a.objectKey,a.contentType,a.size);
 let image=bytes;
 if(a.contentType==="application/pdf"){
  const dir=await mkdtemp(join(tmpdir(),"deskops-pdf-"));
  try{const file=join(dir,"input.pdf");await writeFile(file,bytes);await promisify(execFile)("pdftoppm",["-f","1","-l","1","-scale-to","320","-png","-singlefile",file,join(dir,"preview")],{timeout:15000,maxBuffer:1024*1024});image=await readFile(join(dir,"preview.png"));}finally{await rm(dir,{recursive:true,force:true});}
 }
 const thumb=await sharp(image,{limitInputPixels:25000000}).rotate().resize(320,320,{fit:"inside",withoutEnlargement:true}).jpeg({quality:80}).toBuffer();
 const key=a.objectKey+"/thumbnail.jpg";await putPrivate(key,thumb,"image/jpeg");
 await prisma.attachment.updateMany({where:{id,organisationId,state:"QUEUED"},data:{state:"READY",thumbnailKey:key}});
},{connection:redisConnection(),concurrency:2});
worker.on("failed",(job,error)=>{logger.error({err:error,jobId:job?.id,organisationId:job?.data?.organisationId},"Attachment job failed");captureExceptionWithContext(error,{organisationId:job?.data?.organisationId});if(job&&job.attemptsMade>=(job.opts.attempts||1)){void prisma.attachment.updateMany({where:{id:job.data.id,organisationId:job.data.organisationId,state:"QUEUED"},data:{state:"FAILED"}}).catch((err)=>logger.error({err},"Failed updating attachment state"));const dlq=new Queue("attachments-dlq",{connection:redisConnection()});void dlq.add("thumbnail-dlq",{id:job.data.id,organisationId:job.data.organisationId,originalJobId:job.id,failedReason:error.message},{removeOnComplete:false,removeOnFail:false}).catch((err)=>logger.error({err},"Failed moving job to attachments-dlq")).finally(()=>void dlq.close());}});
worker.on("error",(err)=>logger.error({err},"Attachment worker error"));
for(const signal of ["SIGTERM","SIGINT"] as const)process.once(signal,()=>{void worker.close().then(()=>prisma.$disconnect());});
