import crypto from "node:crypto";
import {
  CommentVisibility,
  InboundEmailAction,
  Prisma,
  TicketPriority,
  TicketStatus,
  UserRole,
} from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { emitCommentCreated, emitTicketCreated } from "../realtime/socket";

export const inboundEmailBodySchema = z
  .object({
    organisationId: z.string().trim().min(1).max(200).optional(),
    messageId: z.string().trim().min(1).max(255),
    senderEmail: z.string().trim().email().max(320),
    subject: z.string().trim().min(1).max(500),
    body: z.string().trim().min(1).max(5000),
    propertyId: z.string().trim().min(1).max(200).optional(),
    unitId: z.string().trim().min(1).max(200).optional(),
    requiredSkillId: z.string().trim().min(1).max(200).optional(),
    priority: z.nativeEnum(TicketPriority).optional(),
    visibility: z.nativeEnum(CommentVisibility).optional(),
  })
  .strict();

export type InboundEmailPayload = z.infer<typeof inboundEmailBodySchema>;

export class InboundEmailError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "InboundEmailError";
  }
}

function getReplyTokenSecret(): string {
  const secret =
    process.env.EMAIL_REPLY_TOKEN_SECRET || process.env.JWT_ACCESS_SECRET;
  if (!secret || !secret.trim()) {
    throw new InboundEmailError(
      500,
      "Inbound email reply token configuration is missing"
    );
  }
  return secret;
}

export function generateEmailReplyToken(
  organisationId: string,
  ticketId: string
): string {
  const secret = getReplyTokenSecret();
  const sig = crypto
    .createHmac("sha256", secret)
    .update(`${organisationId}:${ticketId}`)
    .digest("hex")
    .slice(0, 16);
  return `DESKOPS-${ticketId}-${sig}`;
}

export function extractReplyToken(
  subject: string
): { ticketId: string; signature: string; token: string } | null {
  const match = subject.match(
    /\[(?:ref:\s*)?(DESKOPS-([A-Za-z0-9_-]+)-([a-f0-9]{16}))\]/i
  );
  if (!match) {
    return null;
  }
  return {
    token: match[1],
    ticketId: match[2],
    signature: match[3].toLowerCase(),
  };
}

export function verifyReplyToken(
  organisationId: string,
  ticketId: string,
  signature: string
): boolean {
  const secret = getReplyTokenSecret();
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${organisationId}:${ticketId}`)
    .digest("hex")
    .slice(0, 16);

  const expectedBuf = Buffer.from(expected, "utf8");
  const actualBuf = Buffer.from(signature.toLowerCase(), "utf8");
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

export function verifyWebhookSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined
): { ok: true } | { ok: false; status: number; message: string } {
  const secret = process.env.EMAIL_WEBHOOK_SECRET;
  if (!secret || !secret.trim()) {
    return {
      ok: false,
      status: 500,
      message: "Inbound email webhook configuration is missing",
    };
  }

  if (!signatureHeader || !signatureHeader.trim()) {
    return { ok: false, status: 401, message: "Missing webhook signature" };
  }

  const providedHex = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[a-f0-9]{64}$/i.test(providedHex)) {
    return { ok: false, status: 401, message: "Invalid webhook signature" };
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");

  const expectedBuf = Buffer.from(expectedHex, "hex");
  const providedBuf = Buffer.from(providedHex, "hex");
  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return { ok: false, status: 401, message: "Invalid webhook signature" };
  }

  return { ok: true };
}

function canUserReplyToTicket(
  user: { id: string; role: UserRole },
  ticket: { createdById: string; assignedToId: string | null }
): boolean {
  switch (user.role) {
    case UserRole.ADMIN:
    case UserRole.MANAGER:
      return true;
    case UserRole.RESIDENT:
      return ticket.createdById === user.id;
    case UserRole.TECHNICIAN:
      return ticket.assignedToId === user.id;
    default:
      return false;
  }
}

export interface ProcessedInboundEmailResult {
  status: "processed" | "duplicate_ignored";
  action: InboundEmailAction;
  organisationId: string;
  ticketId: string;
  commentId: string | null;
  replyToken: string;
}

export async function processInboundEmail(params: {
  organisationId: string;
  payload: InboundEmailPayload;
}): Promise<ProcessedInboundEmailResult> {
  const { organisationId, payload } = params;
  const normalizedEmail = payload.senderEmail.trim().toLowerCase();
  const messageId = payload.messageId.trim();

  // Fast-path idempotency check before executing mutations
  const existingMessage = await prisma.inboundEmailMessage.findUnique({
    where: {
      organisationId_providerMessageId: {
        organisationId,
        providerMessageId: messageId,
      },
    },
  });

  if (existingMessage) {
    return {
      status: "duplicate_ignored",
      action: existingMessage.action,
      organisationId,
      ticketId: existingMessage.ticketId,
      commentId: existingMessage.commentId,
      replyToken: generateEmailReplyToken(
        organisationId,
        existingMessage.ticketId
      ),
    };
  }

  const sender = await prisma.user.findUnique({
    where: {
      organisationId_email: {
        organisationId,
        email: normalizedEmail,
      },
    },
    select: {
      id: true,
      role: true,
      name: true,
      email: true,
    },
  });

  if (!sender) {
    throw new InboundEmailError(
      403,
      "Sender is not authorised in this organisation"
    );
  }

  const tokenInfo = extractReplyToken(payload.subject);

  try {
    if (tokenInfo) {
      if (
        !verifyReplyToken(
          organisationId,
          tokenInfo.ticketId,
          tokenInfo.signature
        )
      ) {
        throw new InboundEmailError(403, "Invalid email reply token");
      }

      const result = await prisma.$transaction(async (tx) => {
        const duplicateInTx = await tx.inboundEmailMessage.findUnique({
          where: {
            organisationId_providerMessageId: {
              organisationId,
              providerMessageId: messageId,
            },
          },
        });
        if (duplicateInTx) {
          return {
            status: "duplicate_ignored" as const,
            action: duplicateInTx.action,
            ticketId: duplicateInTx.ticketId,
            commentId: duplicateInTx.commentId,
          };
        }

        const ticket = await tx.ticket.findFirst({
          where: {
            id: tokenInfo.ticketId,
            organisationId,
          },
          select: {
            id: true,
            createdById: true,
            assignedToId: true,
            mergedIntoTicketId: true,
          },
        });

        if (!ticket) {
          throw new InboundEmailError(404, "Ticket not found");
        }

        if (ticket.mergedIntoTicketId) {
          throw new InboundEmailError(
            409,
            "Merged tickets cannot accept email replies"
          );
        }

        if (!canUserReplyToTicket(sender, ticket)) {
          throw new InboundEmailError(
            403,
            "Sender is not authorised to reply to this ticket"
          );
        }

        const visibility = payload.visibility ?? CommentVisibility.PUBLIC;
        if (
          sender.role === UserRole.RESIDENT &&
          visibility !== CommentVisibility.PUBLIC
        ) {
          throw new InboundEmailError(
            403,
            "Residents can only post public replies"
          );
        }

        const comment = await tx.ticketComment.create({
          data: {
            organisationId,
            ticketId: ticket.id,
            authorId: sender.id,
            body: payload.body.trim(),
            visibility,
          },
        });

        await tx.inboundEmailMessage.create({
          data: {
            organisationId,
            providerMessageId: messageId,
            senderEmail: normalizedEmail,
            subject: payload.subject.trim(),
            action: InboundEmailAction.COMMENT_ADDED,
            ticketId: ticket.id,
            commentId: comment.id,
          },
        });

        return {
          status: "processed" as const,
          action: InboundEmailAction.COMMENT_ADDED,
          ticketId: ticket.id,
          commentId: comment.id,
          createdById: ticket.createdById,
          assignedToId: ticket.assignedToId,
          comment,
        };
      });

      if (result.status === "processed") {
        emitCommentCreated({
          organisationId,
          ticketId: result.ticketId,
          createdById: result.createdById,
          assignedToId: result.assignedToId,
          comment: {
            ...result.comment,
            author: {
              id: sender.id,
              name: sender.name,
              role: sender.role,
            },
          },
        });
      }

      return {
        status: result.status,
        action: result.action,
        ticketId: result.ticketId,
        commentId: result.commentId,
        organisationId,
        replyToken: generateEmailReplyToken(organisationId, result.ticketId),
      };
    }

    // Creating a new ticket from email
    if (sender.role === UserRole.TECHNICIAN) {
      throw new InboundEmailError(
        403,
        "Technicians cannot create tickets via email"
      );
    }

    let resolvedPropertyId = payload.propertyId?.trim();
    let resolvedUnitId = payload.unitId?.trim();
    let resolvedResidentId: string | null = null;

    if (resolvedUnitId) {
      const unit = await prisma.unit.findFirst({
        where: {
          id: resolvedUnitId,
          organisationId,
          ...(resolvedPropertyId ? { propertyId: resolvedPropertyId } : {}),
        },
      });
      if (!unit) {
        throw new InboundEmailError(404, "Property or unit not found");
      }
      resolvedPropertyId = unit.propertyId;
      resolvedUnitId = unit.id;
    } else {
      const residentProfile = await prisma.resident.findFirst({
        where: {
          organisationId,
          email: normalizedEmail,
        },
        include: {
          unit: {
            select: { id: true, propertyId: true },
          },
        },
      });

      if (!residentProfile) {
        throw new InboundEmailError(
          400,
          "Property and unit are required to create a ticket from email"
        );
      }

      if (
        resolvedPropertyId &&
        residentProfile.unit.propertyId !== resolvedPropertyId
      ) {
        throw new InboundEmailError(404, "Property or unit not found");
      }

      resolvedPropertyId = residentProfile.unit.propertyId;
      resolvedUnitId = residentProfile.unit.id;
      resolvedResidentId = residentProfile.id;
    }

    if (payload.requiredSkillId) {
      const skill = await prisma.skill.findFirst({
        where: {
          id: payload.requiredSkillId,
          organisationId,
        },
      });
      if (!skill) {
        throw new InboundEmailError(404, "Skill not found");
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const duplicateInTx = await tx.inboundEmailMessage.findUnique({
        where: {
          organisationId_providerMessageId: {
            organisationId,
            providerMessageId: messageId,
          },
        },
      });
      if (duplicateInTx) {
        return {
          status: "duplicate_ignored" as const,
          action: duplicateInTx.action,
          ticketId: duplicateInTx.ticketId,
          commentId: duplicateInTx.commentId,
        };
      }

      const created = await tx.ticket.create({
        data: {
          organisationId,
          propertyId: resolvedPropertyId!,
          unitId: resolvedUnitId!,
          residentId: resolvedResidentId,
          ...(payload.requiredSkillId
            ? { requiredSkillId: payload.requiredSkillId }
            : {}),
          createdById: sender.id,
          title: payload.subject.trim(),
          description: payload.body.trim(),
          priority: payload.priority ?? TicketPriority.MEDIUM,
        },
      });

      await tx.ticketEvent.create({
        data: {
          organisationId,
          ticketId: created.id,
          actorId: sender.id,
          fromStatus: null,
          toStatus: TicketStatus.NEW,
          note: "Ticket created via inbound email",
        },
      });

      await tx.inboundEmailMessage.create({
        data: {
          organisationId,
          providerMessageId: messageId,
          senderEmail: normalizedEmail,
          subject: payload.subject.trim(),
          action: InboundEmailAction.TICKET_CREATED,
          ticketId: created.id,
          commentId: null,
        },
      });

      return {
        status: "processed" as const,
        action: InboundEmailAction.TICKET_CREATED,
        ticketId: created.id,
        commentId: null,
        ticket: created,
      };
    });

    if (result.status === "processed") {
      emitTicketCreated({
        organisationId,
        ticket: result.ticket,
      });
    }

    return {
      status: result.status,
      action: result.action,
      ticketId: result.ticketId,
      commentId: result.commentId,
      organisationId,
      replyToken: generateEmailReplyToken(organisationId, result.ticketId),
    };
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const concurrentRecord = await prisma.inboundEmailMessage.findUnique({
        where: {
          organisationId_providerMessageId: {
            organisationId,
            providerMessageId: messageId,
          },
        },
      });

      if (concurrentRecord) {
        return {
          status: "duplicate_ignored",
          action: concurrentRecord.action,
          organisationId,
          ticketId: concurrentRecord.ticketId,
          commentId: concurrentRecord.commentId,
          replyToken: generateEmailReplyToken(
            organisationId,
            concurrentRecord.ticketId
          ),
        };
      }
    }
    throw error;
  }
}
