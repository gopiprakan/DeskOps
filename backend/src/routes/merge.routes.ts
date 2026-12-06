import { hasRequiredTemperatureCheck, temperatureCheckRequired } from "../services/temperature-closure";
import { Router } from "express";
import { UserRole, TicketStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { authenticate, requireRole, AuthUser } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";
import { getRequestId } from "../middleware/request-id.middleware";
import { recordAuditLog } from "../services/audit.service";
import { emitTicketMerged } from "../realtime/socket";

const router = Router();
const bodySchema = z.object({ duplicateTicketId: z.string().trim().min(1).max(200), note: z.string().trim().max(1000).optional() }).strict();
class MergeError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
router.post("/tickets/:id/merge", authenticate, requireRole(UserRole.ADMIN, UserRole.MANAGER), idempotencyMiddleware, async (req,res) => {
  const targetId = req.params.id;
  const parsed = bodySchema.safeParse(req.body);
  if (typeof targetId !== "string" || !targetId.trim() || !parsed.success) { res.status(400).json({message:"Invalid merge request"}); return; }
  const {duplicateTicketId, note} = parsed.data;
  if (targetId === duplicateTicketId) { res.status(400).json({message:"Cannot merge a ticket into itself"}); return; }
  const auth = res.locals.auth as AuthUser;
  const organisationId = auth.organisationId;
  try {
    const result = await prisma.$transaction(async tx => {
      const locked = await tx.$queryRaw<{id:string}[]>(Prisma.sql`SELECT id FROM "Ticket" WHERE "organisationId" = ${organisationId} AND id IN (${targetId}, ${duplicateTicketId}) ORDER BY id FOR UPDATE`);
      if (locked.length !== 2) throw new MergeError(404,"Ticket not found");
      const target = await tx.ticket.findFirstOrThrow({where:{organisationId,id:targetId}});
      const duplicate = await tx.ticket.findFirstOrThrow({where:{organisationId,id:duplicateTicketId}});
      if (duplicate.status === TicketStatus.CLOSED || duplicate.mergedIntoTicketId) throw new MergeError(409,"Duplicate ticket is already closed or merged");
      if (target.status === TicketStatus.CLOSED || target.mergedIntoTicketId) throw new MergeError(400,"Target ticket is closed or merged");
      if (!(await hasRequiredTemperatureCheck(tx, duplicate))) {
        throw new MergeError(400, temperatureCheckRequired);
      }
      const now = new Date();
      const updated = await tx.ticket.updateMany({where:{organisationId,id:duplicateTicketId,status:duplicate.status,mergedIntoTicketId:null},data:{status:TicketStatus.CLOSED,closedAt:now,mergedIntoTicketId:targetId,mergedAt:now,mergedById:auth.userId}});
      if (updated.count !== 1) throw new MergeError(409,"Ticket changed; retry merge");
      const comments = await tx.ticketComment.updateMany({where:{organisationId,ticketId:duplicateTicketId},data:{ticketId:targetId}});
      const existing = await tx.watcher.findMany({where:{organisationId,ticketId:targetId},select:{userId:true}});
      const dedup = await tx.watcher.deleteMany({where:{organisationId,ticketId:duplicateTicketId,userId:{in:existing.map(x=>x.userId)}}});
      const watchers = await tx.watcher.updateMany({where:{organisationId,ticketId:duplicateTicketId},data:{ticketId:targetId}});
      await tx.ticketEvent.createMany({data:[
        {organisationId,ticketId:duplicateTicketId,actorId:auth.userId,fromStatus:duplicate.status,toStatus:TicketStatus.CLOSED,note:`Merged into ${targetId}${note ? ": "+note : ""}`},
        {organisationId,ticketId:targetId,actorId:auth.userId,fromStatus:target.status,toStatus:target.status,note:`Merged duplicate ${duplicateTicketId}${note ? ": "+note : ""}`}
      ]});
      return {targetTicketId:targetId,duplicateTicketId,commentsTransferred:comments.count,watchersTransferred:watchers.count,watchersDeduplicated:dedup.count,targetCreatedById:target.createdById,targetAssignedToId:target.assignedToId,duplicateCreatedById:duplicate.createdById,duplicateAssignedToId:duplicate.assignedToId};
    });
    emitTicketMerged({
      organisationId,
      targetTicketId: result.targetTicketId,
      duplicateTicketId: result.duplicateTicketId,
      actorId: auth.userId,
      commentsTransferred: result.commentsTransferred,
      watchersTransferred: result.watchersTransferred,
      watchersDeduplicated: result.watchersDeduplicated,
      targetCreatedById: result.targetCreatedById,
      targetAssignedToId: result.targetAssignedToId,
      duplicateCreatedById: result.duplicateCreatedById,
      duplicateAssignedToId: result.duplicateAssignedToId,
    });
    await recordAuditLog({
      organisationId,
      actorId: auth.userId,
      actorRole: auth.role,
      action: "TICKET_MERGED",
      entityType: "Ticket",
      entityId: result.targetTicketId,
      requestId: getRequestId(req, res),
      metadata: {
        duplicateTicketId: result.duplicateTicketId,
        commentsTransferred: result.commentsTransferred,
        watchersTransferred: result.watchersTransferred,
        watchersDeduplicated: result.watchersDeduplicated,
      },
    });
    res.status(200).json({
      message:"Tickets merged successfully",
      targetTicketId: result.targetTicketId,
      duplicateTicketId: result.duplicateTicketId,
      commentsTransferred: result.commentsTransferred,
      watchersTransferred: result.watchersTransferred,
      watchersDeduplicated: result.watchersDeduplicated,
    });
  } catch (error) {
    if (error instanceof MergeError) { res.status(error.status).json({message:error.message}); return; }
    if (error instanceof Prisma.PrismaClientKnownRequestError && ["P2002","P2034"].includes(error.code)) { res.status(409).json({message:"Concurrent merge conflict; retry"}); return; }
    console.error("Ticket merge failed",error);
    res.status(500).json({message:"Ticket merge failed"});
  }
});
export default router;
