import { Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import { scrubSensitiveData } from "../config/sentry";
import { logger } from "../config/logger";

export interface RecordAuditLogInput {
  organisationId: string;
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  requestId?: string | null;
  metadata?: Record<string, unknown> | null;
}

export async function recordAuditLog(
  input: RecordAuditLogInput,
  dbClient: unknown = prisma
): Promise<{ id: string } | null> {
  const db = dbClient as {
    auditLog?: {
      create?: (args: {
        data: Prisma.AuditLogUncheckedCreateInput;
        select?: { id: true };
      }) => Promise<{ id: string }>;
    };
  };

  if (typeof db?.auditLog?.create !== "function") {
    return null;
  }

  const sanitizedMetadata =
    input.metadata !== undefined && input.metadata !== null
      ? (scrubSensitiveData(input.metadata) as Prisma.InputJsonValue)
      : Prisma.JsonNull;

  try {
    return await db.auditLog.create({
      data: {
        organisationId: input.organisationId,
        actorId: input.actorId ?? null,
        actorRole: input.actorRole ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        requestId: input.requestId ?? null,
        metadata: sanitizedMetadata,
      },
      select: { id: true },
    });
  } catch (error) {
    logger.error(
      {
        err: error,
        organisationId: input.organisationId,
        action: input.action,
        requestId: input.requestId,
      },
      "Failed to write audit log"
    );
    return null;
  }
}

export function encodeAuditCursor(entry: {
  createdAt: Date | string;
  id: string;
}): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: new Date(entry.createdAt).toISOString(),
      id: entry.id,
    }),
    "utf8"
  ).toString("base64url");
}

export function decodeAuditCursor(
  cursor: string
): { createdAt: Date; id: string } | null {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(raw) as { createdAt?: unknown; id?: unknown };
    if (
      typeof parsed?.createdAt !== "string" ||
      typeof parsed?.id !== "string" ||
      !parsed.id.trim()
    ) {
      return null;
    }
    const createdAt = new Date(parsed.createdAt);
    if (Number.isNaN(createdAt.getTime())) {
      return null;
    }
    return { createdAt, id: parsed.id };
  } catch {
    return null;
  }
}
