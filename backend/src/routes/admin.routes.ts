import { Router, Request, Response } from "express";
import { Prisma, UserRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";
import { getRequestId } from "../middleware/request-id.middleware";
import {
  decodeAuditCursor,
  encodeAuditCursor,
  recordAuditLog,
} from "../services/audit.service";
import {
  listTenantFailedJobs,
  MANAGED_QUEUES,
  replayTenantFailedJob,
} from "../services/queue-admin.service";

const router = Router();

const failedJobsQuerySchema = z.object({
  queue: z.enum(MANAGED_QUEUES).optional(),
  start: z.coerce.number().int().min(0).max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const replayParamsSchema = z.object({
  queueName: z.enum(MANAGED_QUEUES),
  jobId: z.string().trim().min(1).max(200),
});

const auditLogQuerySchema = z.object({
  action: z.string().trim().min(1).max(120).optional(),
  entityType: z.string().trim().min(1).max(120).optional(),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

router.get(
  "/admin/queues/failed",
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = failedJobsQuerySchema.safeParse({
      queue: req.query.queue,
      start: req.query.start,
      limit: req.query.limit,
    });

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid failed-job query parameters" });
      return;
    }

    const queueName = parsed.data.queue ?? "attachments";
    const start = parsed.data.start ?? 0;
    const limit = parsed.data.limit ?? 25;

    try {
      const result = await listTenantFailedJobs({
        organisationId: auth.organisationId,
        queueName,
        start,
        limit,
      });

      res.status(200).json({
        message: "Failed jobs retrieved successfully",
        queueName,
        count: result.jobs.length,
        totalMatching: result.totalMatching,
        jobs: result.jobs,
      });
    } catch (error) {
      console.error("Failed-job inspection error:", error);
      res.status(503).json({ message: "Queue service unavailable" });
    }
  }
);

router.post(
  "/admin/queues/:queueName/jobs/:jobId/replay",
  authenticate,
  requireRole(UserRole.ADMIN),
  idempotencyMiddleware,
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = replayParamsSchema.safeParse({
      queueName: req.params.queueName,
      jobId: req.params.jobId,
    });

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid queue name or job ID" });
      return;
    }

    const { queueName, jobId } = parsed.data;

    try {
      const outcome = await replayTenantFailedJob({
        organisationId: auth.organisationId,
        queueName,
        jobId,
      });

      if (outcome.status === "NOT_FOUND") {
        res.status(404).json({ message: "Failed job not found" });
        return;
      }

      if (outcome.status === "INVALID_STATE") {
        res.status(409).json({
          message: `Job is in '${outcome.currentState}' state and cannot be replayed`,
        });
        return;
      }

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "ADMIN_FAILED_JOB_REPLAYED",
        entityType: "BullMQJob",
        entityId: outcome.jobId,
        requestId: getRequestId(req, res),
        metadata: {
          queueName: outcome.queueName,
          attachmentId: outcome.attachmentId,
        },
      });

      res.status(200).json({
        message: "Failed job replayed successfully",
        queueName: outcome.queueName,
        jobId: outcome.jobId,
        attachmentId: outcome.attachmentId,
      });
    } catch (error) {
      console.error("Failed-job replay error:", error);
      res.status(503).json({ message: "Queue service unavailable" });
    }
  }
);

router.get(
  "/admin/audit-logs",
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = auditLogQuerySchema.safeParse({
      action: req.query.action,
      entityType: req.query.entityType,
      cursor: req.query.cursor,
      limit: req.query.limit,
    });

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid audit-log query parameters" });
      return;
    }

    const { action, entityType, cursor, limit: requestedLimit } = parsed.data;
    const limit = requestedLimit ?? 50;

    const decodedCursor = cursor ? decodeAuditCursor(cursor) : null;
    if (cursor && !decodedCursor) {
      res.status(400).json({ message: "Invalid pagination cursor" });
      return;
    }

    try {
      const where: Prisma.AuditLogWhereInput = {
        organisationId: auth.organisationId,
        ...(action ? { action } : {}),
        ...(entityType ? { entityType } : {}),
        ...(decodedCursor
          ? {
              AND: [
                {
                  OR: [
                    { createdAt: { lt: decodedCursor.createdAt } },
                    {
                      createdAt: decodedCursor.createdAt,
                      id: { lt: decodedCursor.id },
                    },
                  ],
                },
              ],
            }
          : {}),
      };

      const rows = await prisma.auditLog.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
      });

      const hasMore = rows.length > limit;
      const auditLogs = hasMore ? rows.slice(0, limit) : rows;
      const last = auditLogs[auditLogs.length - 1];
      const nextCursor = hasMore && last ? encodeAuditCursor(last) : null;

      res.status(200).json({
        message: "Audit logs retrieved successfully",
        count: auditLogs.length,
        auditLogs,
        nextCursor,
        pagination: {
          limit,
          hasMore,
          nextCursor,
        },
      });
    } catch (error) {
      console.error("Audit log retrieval error:", error);
      res.status(500).json({ message: "Audit log retrieval failed" });
    }
  }
);

export default router;
