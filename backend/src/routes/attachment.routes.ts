import {Router} from "express";
import {randomUUID} from "node:crypto";
import {z} from "zod";
import {prisma} from "../config/prisma";
import {authenticate,AuthUser} from "../middleware/auth.middleware";
import {idempotencyMiddleware} from "../middleware/idempotency.middleware";
import {MAX_BYTES,types,uploadUrl,downloadUrl,verifiedBytes,putPrivate,enqueueAttachment} from "../services/attachment-storage";
const router=Router();
const input=z.object({filename:z.string().trim().min(1).max(200).regex(/^[^/\\\x00-\x1f]+$/),contentType:z.enum(types),size:z.number().int().min(1).max(MAX_BYTES)}).strict();
async function accessible(auth:AuthUser,id:string){
 return prisma.ticket.findFirst({where:{organisationId:auth.organisationId,id,...(auth.role==="RESIDENT"?{createdById:auth.userId}:auth.role==="TECHNICIAN"?{assignedToId:auth.userId}:["ADMIN","MANAGER"].includes(auth.role)?{}:{id:"__denied__"})}});
}
router.post("/tickets/:id/attachments",authenticate,idempotencyMiddleware,async(req,res)=>{
 const auth=res.locals.auth as AuthUser;const id=req.params.id;
 if(typeof id!=="string"){res.sendStatus(400);return;}
 const parsed=input.safeParse(req.body);if(!parsed.success){res.status(400).json({message:"Invalid attachment metadata"});return;}
 try{
  const ticket=await accessible(auth,id);if(!ticket){res.sendStatus(404);return;}if(ticket.mergedIntoTicketId){res.sendStatus(409);return;}
  const attachmentId=randomUUID();const prefix=`tenants/${encodeURIComponent(auth.organisationId)}/attachments/${attachmentId}`;
  const url=await uploadUrl(prefix+"/upload",parsed.data.contentType,parsed.data.size);
  await prisma.attachment.create({data:{...parsed.data,id:attachmentId,organisationId:auth.organisationId,ticketId:id,uploaderId:auth.userId,uploadKey:prefix+"/upload",objectKey:prefix+"/verified"}});
  res.status(201).json({id:attachmentId,uploadUrl:url,expiresIn:300});
 }catch(e){console.error("Attachment initiation failed",e);res.status(503).json({message:"Attachment service unavailable"});}
});
router.post("/tickets/:id/attachments/:attachmentId/complete",authenticate,async(req,res)=>{
 const auth=res.locals.auth as AuthUser;const {id,attachmentId}=req.params;
 if(typeof id!=="string"||typeof attachmentId!=="string"){res.sendStatus(400);return;}
 try{
  const ticket=await accessible(auth,id);if(!ticket){res.sendStatus(404);return;}if(ticket.mergedIntoTicketId){res.sendStatus(409);return;}
  const a=await prisma.attachment.findFirst({where:{id:attachmentId,organisationId:auth.organisationId,ticketId:id,uploaderId:auth.userId}});
  if(!a){res.sendStatus(404);return;}
  if(a.state==="READY"){res.json({state:a.state});return;}if(a.state==="FAILED"){res.sendStatus(409);return;}
  if(a.state==="PENDING"){
   let bytes:Buffer;try{bytes=await verifiedBytes(a.uploadKey,a.contentType,a.size);}catch{res.status(422).json({message:"Upload missing or invalid"});return;}
   await putPrivate(a.objectKey,bytes,a.contentType);
   await prisma.attachment.updateMany({where:{id:a.id,organisationId:auth.organisationId,state:"PENDING"},data:{state:"QUEUED"}});
  }
  await enqueueAttachment(a.id,auth.organisationId);res.status(202).json({state:"QUEUED"});
 }catch(e){console.error("Attachment completion failed",e);res.status(503).json({message:"Attachment service unavailable; retry completion"});}
});
router.get("/tickets/:id/attachments",authenticate,async(req,res)=>{
 const auth=res.locals.auth as AuthUser;const id=req.params.id;if(typeof id!=="string"){res.sendStatus(400);return;}
 try{if(!await accessible(auth,id)){res.sendStatus(404);return;}const attachments=await prisma.attachment.findMany({where:{organisationId:auth.organisationId,ticketId:id},select:{id:true,filename:true,contentType:true,size:true,state:true,createdAt:true}});res.json({attachments});}catch{res.sendStatus(500);}
});
router.get("/tickets/:id/attachments/:attachmentId/download",authenticate,async(req,res)=>{
 const auth=res.locals.auth as AuthUser;const {id,attachmentId}=req.params;if(typeof id!=="string"||typeof attachmentId!=="string"){res.sendStatus(400);return;}
 try{if(!await accessible(auth,id)){res.sendStatus(404);return;}const a=await prisma.attachment.findFirst({where:{id:attachmentId,organisationId:auth.organisationId,ticketId:id,state:"READY"}});if(!a){res.sendStatus(404);return;}res.json({url:await downloadUrl(a.objectKey),thumbnailUrl:a.thumbnailKey?await downloadUrl(a.thumbnailKey):null});}catch{res.sendStatus(503);}
});
export default router;
