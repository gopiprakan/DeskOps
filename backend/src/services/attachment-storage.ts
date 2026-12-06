import { S3Client, PutObjectCommand, GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Queue } from "bullmq";
export const MAX_BYTES=10*1024*1024;
export const types=["image/jpeg","image/png","application/pdf"] as const;
export function validSignature(b:Buffer,t:string):boolean {
 if(t==="image/png") return b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
 if(t==="image/jpeg") return b.length>=3 && b[0]===255 && b[1]===216 && b[2]===255;
 return t==="application/pdf" && b.subarray(0,5).toString()==="%PDF-";
}
export function storage(){
 const bucket=process.env.S3_BUCKET;
 if(!bucket) throw new Error("S3_BUCKET missing");
 const client=new S3Client({region:process.env.S3_REGION||"us-east-1",endpoint:process.env.S3_ENDPOINT,forcePathStyle:true});
 return {client,bucket};
}
export function redisConnection(){
 const u=new URL(process.env.REDIS_URL||"redis://localhost:6379");
 return {host:u.hostname,port:Number(u.port||6379),username:u.username?decodeURIComponent(u.username):undefined,password:u.password?decodeURIComponent(u.password):undefined,db:Number(u.pathname.slice(1)||0),...(u.protocol==="rediss:"?{tls:{}}:{})};
}
export async function uploadUrl(key:string,type:string,size:number){
 const {client,bucket}=storage();
 try{return await getSignedUrl(client,new PutObjectCommand({Bucket:bucket,Key:key,ContentType:type,ContentLength:size}),{expiresIn:300,signableHeaders:new Set(["content-type","content-length"])});}finally{client.destroy();}
}
export async function downloadUrl(key:string){
 const {client,bucket}=storage();
 try{return await getSignedUrl(client,new GetObjectCommand({Bucket:bucket,Key:key,ResponseContentDisposition:"attachment"}),{expiresIn:120});}finally{client.destroy();}
}
export async function verifiedBytes(key:string,type:string,size:number){
 const {client,bucket}=storage();
 try{
  const head=await client.send(new HeadObjectCommand({Bucket:bucket,Key:key}));
  if(head.ContentLength!==size||head.ContentType!==type||size>MAX_BYTES)throw new Error("File metadata mismatch");
  const obj=await client.send(new GetObjectCommand({Bucket:bucket,Key:key,IfMatch:head.ETag}));
  const chunks:Buffer[]=[];let total=0;
  for await(const chunk of obj.Body as AsyncIterable<Uint8Array>){total+=chunk.length;if(total>size||total>MAX_BYTES)throw new Error("File exceeds limit");chunks.push(Buffer.from(chunk));}
  const bytes=Buffer.concat(chunks);if(total!==size||!validSignature(bytes,type))throw new Error("Invalid file signature");return bytes;
 }finally{client.destroy();}
}
export async function putPrivate(key:string,bytes:Buffer,type:string){
 const {client,bucket}=storage();try{await client.send(new PutObjectCommand({Bucket:bucket,Key:key,Body:bytes,ContentType:type}));}finally{client.destroy();}
}
export async function enqueueAttachment(id:string,organisationId:string){
 const q=new Queue("attachments",{connection:redisConnection()});try{await q.add("thumbnail",{id,organisationId},{jobId:id,attempts:4,backoff:{type:"exponential",delay:2000},removeOnComplete:false,removeOnFail:false});}finally{await q.close();}
}
