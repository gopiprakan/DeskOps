import {beforeAll,afterAll,describe,it,expect} from "vitest";
import request from "supertest";
import sharp from "sharp";
import {spawn,ChildProcess} from "node:child_process";
import {once} from "node:events";
import {Queue} from "bullmq";
import {CreateBucketCommand,GetObjectCommand} from "@aws-sdk/client-s3";
import app from "../../src/app";
import {prisma} from "../../src/config/prisma";
import {storage,redisConnection} from "../../src/services/attachment-storage";
import {assertIntegrationEnv,cleanTestDatabase,seedOrganisationFixture,createSeededTicket,loginAndGetToken} from "./helpers";
function pdfFixture(){
 const stream="0 0 1 rg 10 10 80 80 re f\n";
 const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Kids [3 0 R] /Count 1 >>","<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Resources << >> /Contents 4 0 R >>",`<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}endstream`];
 let s="%PDF-1.4\n";const offsets=[0];
 objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(s));s+=`${i+1} 0 obj\n${o}\nendobj\n`;});
 const x=Buffer.byteLength(s);s+="xref\n0 5\n0000000000 65535 f \n"+offsets.slice(1).map(n=>String(n).padStart(10,"0")+" 00000 n \n").join("")+`trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;return Buffer.from(s);
}
describe.skipIf(process.env.DESKOPS_LIVE_ATTACHMENTS!=="true")("Live S3 and BullMQ attachments",()=>{
 let worker:ChildProcess|undefined,queue:Queue|undefined,token:string,foreign:string,path:string;
 beforeAll(async()=>{
  assertIntegrationEnv();
  if(process.env.S3_ENDPOINT!=="http://127.0.0.1:19000"||process.env.S3_BUCKET!=="deskops-attachments-test"||process.env.REDIS_URL!=="redis://127.0.0.1:16379")throw Error("Unsafe live attachment test endpoints");
  await cleanTestDatabase();
  const {client,bucket}=storage();try{await client.send(new CreateBucketCommand({Bucket:bucket}));}finally{client.destroy();}
  queue=new Queue("attachments",{connection:redisConnection()});
  const a=await seedOrganisationFixture("Live"),b=await seedOrganisationFixture("Foreign");
  const ticket=await createSeededTicket({organisationId:a.organisationId,propertyId:a.propertyId,unitId:a.unitId,createdById:a.resident1.id});
  path="/api/v1/tickets/"+ticket.id+"/attachments";
  token=await loginAndGetToken(app,a.organisationId,a.resident1);foreign=await loginAndGetToken(app,b.organisationId,b.admin);
  worker=spawn(process.execPath,["dist/workers/attachments.js"],{env:process.env,stdio:"inherit"});
 },30000);
 afterAll(async()=>{
  if(worker&&worker.exitCode===null&&worker.signalCode===null){const done=once(worker,"exit");worker.kill("SIGTERM");await Promise.race([done,new Promise(resolve=>setTimeout(resolve,3000))]);if(worker.exitCode===null&&worker.signalCode===null)worker.kill("SIGKILL");}
  await queue?.close();await prisma.$disconnect();
 },10000);
 async function upload(bytes:Buffer,type:string){
  const r=await request(app).post(path).set("Authorization","Bearer "+token).send({filename:"test."+(type==="application/pdf"?"pdf":type==="image/jpeg"?"jpg":"png"),contentType:type,size:bytes.length}).expect(201);
  const response=await fetch(r.body.uploadUrl,{method:"PUT",headers:{"Content-Type":type,"Content-Length":String(bytes.length)},body:new Uint8Array(bytes)});
  expect(response.ok,await response.text()).toBe(true);
  return r.body.id as string;
 }
 function complete(id:string){return request(app).post(path+"/"+id+"/complete").set("Authorization","Bearer "+token);}
 async function ready(id:string){
  for(let i=0;i<120;i++){const a=await prisma.attachment.findUniqueOrThrow({where:{id}});if(a.state==="READY"||a.state==="FAILED")return a;await new Promise(r=>setTimeout(r,250));}
  throw Error("Thumbnail worker timed out");
 }
 for(const type of ["image/png","image/jpeg","application/pdf"]){
  it("uploads and generates a real thumbnail for "+type,async()=>{
   const bytes=type==="application/pdf"?pdfFixture():type==="image/jpeg"?await sharp({create:{width:640,height:480,channels:3,background:"#336699"}}).jpeg().toBuffer():await sharp({create:{width:640,height:480,channels:3,background:"#336699"}}).png().toBuffer();
   const id=await upload(bytes,type);await complete(id).expect(202);
   const a=await ready(id);expect(a.state).toBe("READY");expect(a.thumbnailKey).toBeTruthy();
   const job=await queue!.getJob(id);expect(job).toBeTruthy();
   const r=await request(app).get(path+"/"+id+"/download").set("Authorization","Bearer "+token).expect(200);
   const original=await fetch(r.body.url);expect(original.ok).toBe(true);expect(Buffer.from(await original.arrayBuffer())).toEqual(bytes);
   const thumb=await fetch(r.body.thumbnailUrl);expect(thumb.ok).toBe(true);
   const meta=await sharp(Buffer.from(await thumb.arrayBuffer())).metadata();expect(meta.format).toBe("jpeg");expect(meta.width).toBeGreaterThan(0);expect(meta.width).toBeLessThanOrEqual(320);expect(meta.height).toBeLessThanOrEqual(320);
   await request(app).get(path+"/"+id+"/download").set("Authorization","Bearer "+foreign).expect(404);
   const {client,bucket}=storage();try{const object=await client.send(new GetObjectCommand({Bucket:bucket,Key:a.objectKey}));expect(Buffer.from(await object.Body!.transformToByteArray())).toEqual(bytes);}finally{client.destroy();}
  },45000);
 }
 it("rejects real uploaded bytes with spoofed MIME",async()=>{
  const id=await upload(Buffer.from("not a PNG"),"image/png");await complete(id).expect(422);
  expect((await prisma.attachment.findUniqueOrThrow({where:{id}})).state).toBe("PENDING");expect(await queue!.getJob(id)).toBeUndefined();
 },15000);
});
