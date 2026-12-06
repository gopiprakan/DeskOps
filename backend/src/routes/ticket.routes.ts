
import { Router, Request, Response } from "express";
import { Prisma, TicketPriority, TicketStatus, UserRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import {
  getReopenWindowHours,
  InvalidTicketConfigError,
} from "../config/ticket-lifecycle";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";
import { getRequestId } from "../middleware/request-id.middleware";
import { recordAuditLog } from "../services/audit.service";
import {
  emitTicketAssigned,
  emitTicketCreated,
  emitTicketStatusUpdated,
} from "../realtime/socket";

const router = Router();

const listTicketsQuerySchema = z.object({
  status: z.nativeEnum(TicketStatus).optional(),
  cursor: z.string().trim().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

const assignTicketBodySchema = z.object({
  technicianId: z.string().trim().min(1).max(200),
});

const createTicketBodySchema = z.object({
  propertyId: z.string().min(1).max(200),
  unitId: z.string().min(1).max(200),
  residentId: z.string().max(200).nullable().optional(),
  requiredSkillId: z.string().trim().min(1).max(200).nullable().optional(),
  title: z.string().trim().min(1).max(500),
  description: z.string().trim().min(1).max(5000),
  priority: z.nativeEnum(TicketPriority).optional(),
  isTemperatureControlled: z.boolean().optional(),
  temperatureZone: z.string().optional(),
  temperatureReading: z
    .number()
    .refine((v) => Number.isFinite(v) && v >= -9999.99 && v <= 9999.99)
    .optional()
    .nullable(),
});

const updateStatusBodySchema = z.object({
  status: z.nativeEnum(TicketStatus),
  note: z.string().max(1000).optional(),
});

function encodeTicketCursor(ticket: { createdAt: Date | string; id: string }): string {
  const payload = JSON.stringify({
    createdAt: new Date(ticket.createdAt).toISOString(),
    id: ticket.id,
  });
  return Buffer.from(payload, "utf8").toString("base64url");
}

function decodeTicketCursor(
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
    const date = new Date(parsed.createdAt);
    if (Number.isNaN(date.getTime())) {
      return null;
    }
    return { createdAt: date, id: parsed.id };
  } catch {
    return null;
  }
}

function getTicketReadDenialMessage(
  auth: AuthUser,
  ticket: { createdById: string; assignedToId: string | null }
): string | null {
  if (auth.role === UserRole.RESIDENT && ticket.createdById !== auth.userId) {
    return "Residents can only view tickets they created";
  }

  if (auth.role === UserRole.TECHNICIAN && ticket.assignedToId !== auth.userId) {
    return "Technicians can only view tickets assigned to them";
  }

  return null;
}

router.post(
  "/tickets",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER, UserRole.RESIDENT),
  idempotencyMiddleware,
  async (req: Request, res: Response) => {
    try {
      const rawBody = req.body ?? {};
      const parsedBody = createTicketBodySchema.safeParse(rawBody);
      if (!parsedBody.success) {
        const firstPath = parsedBody.error.issues[0]?.path[0];
        if (firstPath === "priority") {
          res.status(400).json({ message: "Invalid ticket priority" });
          return;
        }
        if (firstPath === "residentId") {
          res.status(400).json({ message: "Invalid resident ID" });
          return;
        }
        if (firstPath === "requiredSkillId") {
          res.status(400).json({ message: "Invalid required skill ID" });
          return;
        }
        if (firstPath === "isTemperatureControlled") {
          res.status(400).json({ message: "Invalid temperature control value" });
          return;
        }
        if (firstPath === "temperatureReading") {
          res.status(400).json({ message: "A valid temperature reading is required" });
          return;
        }
        res.status(400).json({ message: "Required ticket fields are missing" });
        return;
      }

      const {
        propertyId,
        unitId,
        residentId,
        requiredSkillId,
        title,
        description,
        priority,
        isTemperatureControlled,
        temperatureZone,
        temperatureReading,
      } = parsedBody.data;

      const auth = res.locals.auth;
      const selectedPriority = priority ?? TicketPriority.MEDIUM;
      const trimmedRequiredSkillId = requiredSkillId ? requiredSkillId.trim() : null;
      const temperatureControlled = isTemperatureControlled === true;

      if (
        temperatureControlled &&
        (typeof temperatureZone !== "string" || !temperatureZone.trim())
      ) {
        res.status(400).json({ message: "Temperature zone is required" });
        return;
      }

      if (
        temperatureControlled &&
        (temperatureReading === undefined || temperatureReading === null)
      ) {
        res.status(400).json({ message: "A valid temperature reading is required" });
        return;
      }

      const unit = await prisma.unit.findFirst({
        where: {
          id: unitId,
          organisationId: auth.organisationId,
          propertyId,
        },
      });

      if (!unit) {
        res.status(404).json({ message: "Property or unit not found" });
        return;
      }

      if (residentId) {
        const resident = await prisma.resident.findFirst({
          where: {
            id: residentId,
            organisationId: auth.organisationId,
            unitId,
          },
        });

        if (!resident) {
          res.status(404).json({ message: "Resident not found" });
          return;
        }
      }

      if (trimmedRequiredSkillId) {
        const skill = await prisma.skill.findFirst({
          where: {
            id: trimmedRequiredSkillId,
            organisationId: auth.organisationId,
          },
        });

        if (!skill) {
          res.status(404).json({ message: "Skill not found" });
          return;
        }
      }

      const ticket = await prisma.$transaction(async (tx) => {
        const created = await tx.ticket.create({
          data: {
            organisationId: auth.organisationId,
            propertyId,
            unitId,
            residentId: residentId || null,
            ...(trimmedRequiredSkillId
              ? { requiredSkillId: trimmedRequiredSkillId }
              : {}),
            createdById: auth.userId,
            title: title.trim(),
            description: description.trim(),
            priority: selectedPriority,
            isTemperatureControlled: temperatureControlled,
            temperatureZone:
              temperatureControlled && temperatureZone
                ? temperatureZone.trim()
                : null,
            temperatureReading: temperatureControlled ? temperatureReading : null,
          },
        });

        await tx.ticketEvent.create({
          data: {
            organisationId: auth.organisationId,
            ticketId: created.id,
            actorId: auth.userId,
            fromStatus: null,
            toStatus: TicketStatus.NEW,
            note: "Ticket created",
          },
        });

        return created;
      });

      emitTicketCreated({
        organisationId: auth.organisationId,
        ticket,
      });

      res.status(201).json({
        message: "Ticket created successfully",
        ticket,
      });
    } catch (error) {
      console.error("Ticket creation error:", error);
      res.status(500).json({ message: "Ticket creation failed" });
    }
  }
);

router.get(
  "/tickets",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth;
      const parsedQuery = listTicketsQuerySchema.safeParse({
        status: req.query.status,
        cursor: req.query.cursor,
        limit: req.query.limit,
      });

      if (!parsedQuery.success) {
        const firstPath = parsedQuery.error.issues[0]?.path[0];
        if (firstPath === "status") {
          res.status(400).json({ message: "Invalid ticket status" });
          return;
        }
        res.status(400).json({ message: "Invalid ticket query parameters" });
        return;
      }

      const { status, cursor, limit: requestedLimit } = parsedQuery.data;
      const limit = requestedLimit ?? 50;

      const decodedCursor = cursor ? decodeTicketCursor(cursor) : null;
      if (cursor && !decodedCursor) {
        res.status(400).json({ message: "Invalid pagination cursor" });
        return;
      }

      const roleFilter: Record<string, any> = {};
      if (auth.role === UserRole.RESIDENT) {
        roleFilter.createdById = auth.userId;
      } else if (auth.role === UserRole.TECHNICIAN) {
        roleFilter.assignedToId = auth.userId;
      }

      const where: Prisma.TicketWhereInput = {
        organisationId: auth.organisationId,
        ...roleFilter,
        ...(status ? { status } : {}),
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

      const rows = await prisma.ticket.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        include: {
          property: {
            select: { id: true, name: true },
          },
          unit: {
            select: { id: true, unitNumber: true },
          },
          resident: {
            select: { id: true, name: true },
          },
          assignedTo: {
            select: { id: true, name: true },
          },
          requiredSkill: {
            select: { id: true, name: true },
          },
        },
      });

      const hasMore = rows.length > limit;
      const tickets = hasMore ? rows.slice(0, limit) : rows;
      const lastTicket = tickets[tickets.length - 1];
      const nextCursor =
        hasMore && lastTicket && lastTicket.createdAt
          ? encodeTicketCursor({
            createdAt: lastTicket.createdAt,
            id: lastTicket.id,
          })
          : null;

      res.status(200).json({
        message: "Tickets retrieved successfully",
        count: tickets.length,
        tickets,
        nextCursor,
        pagination: {
          limit,
          hasMore,
          nextCursor,
        },
      });
    } catch (error) {
      console.error("Ticket listing error:", error);
      res.status(500).json({ message: "Ticket listing failed" });
    }
  }
);

router.get(
  "/tickets/metrics",
  authenticate,
  requireRole(
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TECHNICIAN,
    UserRole.RESIDENT
  ),
  async (_req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;

      const roleFilter: Prisma.TicketWhereInput =
        auth.role === UserRole.RESIDENT
          ? { createdById: auth.userId }
          : auth.role === UserRole.TECHNICIAN
            ? { assignedToId: auth.userId }
            : {};

      const baseWhere: Prisma.TicketWhereInput = {
        organisationId: auth.organisationId,
        ...roleFilter,
      };

      const openStatuses: TicketStatus[] = [
        TicketStatus.NEW,
        TicketStatus.TRIAGED,
        TicketStatus.ASSIGNED,
        TicketStatus.IN_PROGRESS,
        TicketStatus.ON_HOLD,
      ];

      const [groupedStatuses, highUrgentOpen, tempControlledOpen] =
        await Promise.all([
          prisma.ticket.groupBy({
            by: ["status"],
            where: baseWhere,
            _count: { _all: true },
          }),
          prisma.ticket.count({
            where: {
              ...baseWhere,
              status: { in: openStatuses },
              priority: { in: [TicketPriority.HIGH, TicketPriority.URGENT] },
            },
          }),
          prisma.ticket.count({
            where: {
              ...baseWhere,
              status: { in: openStatuses },
              isTemperatureControlled: true,
            },
          }),
        ]);

      const byStatus: Record<TicketStatus, number> = {
        NEW: 0,
        TRIAGED: 0,
        ASSIGNED: 0,
        IN_PROGRESS: 0,
        ON_HOLD: 0,
        RESOLVED: 0,
        CLOSED: 0,
      };

      let total = 0;
      for (const row of groupedStatuses) {
        const count = row._count._all;
        byStatus[row.status] = count;
        total += count;
      }

      const openCount =
        byStatus.NEW +
        byStatus.TRIAGED +
        byStatus.ASSIGNED +
        byStatus.IN_PROGRESS +
        byStatus.ON_HOLD;

      res.status(200).json({
        message: "Ticket metrics retrieved successfully",
        metrics: {
          total,
          open: openCount,
          resolved: byStatus.RESOLVED,
          closed: byStatus.CLOSED,
          highUrgentOpen,
          tempControlledOpen,
          byStatus,
        },
      });
    } catch (error) {
      console.error("Ticket metrics error:", error);
      res.status(500).json({ message: "Failed to retrieve ticket metrics" });
    }
  }
);

router.get(
  "/tickets/:id",
  authenticate,
  requireRole(
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TECHNICIAN,
    UserRole.RESIDENT
  ),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const ticketId = req.params.id;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      const ticket = await prisma.ticket.findFirst({
        where: {
          id: ticketId,
          organisationId: auth.organisationId,
        },
        include: {
          property: {
            select: { id: true, name: true, address: true },
          },
          unit: {
            select: { id: true, unitNumber: true },
          },
          resident: {
            select: { id: true, name: true },
          },
          createdBy: {
            select: { id: true, name: true, role: true },
          },
          assignedTo: {
            select: { id: true, name: true, role: true },
          },
          requiredSkill: {
            select: { id: true, name: true },
          },
        },
      });

      if (!ticket) {
        res.status(404).json({ message: "Ticket not found" });
        return;
      }

      const denialMessage = getTicketReadDenialMessage(auth, ticket);
      if (denialMessage) {
        res.status(403).json({ message: denialMessage });
        return;
      }

      res.status(200).json({
        message: "Ticket retrieved successfully",
        ticket,
      });
    } catch (error) {
      console.error("Ticket retrieval error:", error);
      res.status(500).json({ message: "Ticket retrieval failed" });
    }
  }
);

router.get(
  "/tickets/:id/history",
  authenticate,
  requireRole(
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TECHNICIAN,
    UserRole.RESIDENT
  ),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const ticketId = req.params.id;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      const ticket = await prisma.ticket.findFirst({
        where: {
          id: ticketId,
          organisationId: auth.organisationId,
        },
        select: {
          id: true,
          createdById: true,
          assignedToId: true,
        },
      });

      if (!ticket) {
        res.status(404).json({ message: "Ticket not found" });
        return;
      }

      const denialMessage = getTicketReadDenialMessage(auth, ticket);
      if (denialMessage) {
        res.status(403).json({ message: denialMessage });
        return;
      }

      const events = await prisma.ticketEvent.findMany({
        where: {
          ticketId,
          organisationId: auth.organisationId,
        },
        orderBy: {
          createdAt: "asc",
        },
        include: {
          actor: {
            select: { id: true, name: true, role: true },
          },
        },
      });

      res.status(200).json({
        message: "Ticket history retrieved successfully",
        ticketId,
        count: events.length,
        events,
      });
    } catch (error) {
      console.error("Ticket history retrieval error:", error);
      res.status(500).json({ message: "Ticket history retrieval failed" });
    }
  }
);

const allowedTransitions: Record<TicketStatus, TicketStatus[]> = {
  NEW: [TicketStatus.TRIAGED],
  // Assignment must go through the assignment endpoint so a technician is set.
  TRIAGED: [],
  ASSIGNED: [TicketStatus.IN_PROGRESS],
  IN_PROGRESS: [TicketStatus.ON_HOLD, TicketStatus.RESOLVED],
  ON_HOLD: [TicketStatus.IN_PROGRESS],
  // Reopening RESOLVED -> IN_PROGRESS is governed by the configurable reopen window.
  RESOLVED: [TicketStatus.CLOSED, TicketStatus.IN_PROGRESS],
  CLOSED: [],
};

router.patch(
  "/tickets/:id/assign",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth;
      const ticketId = req.params.id;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      const parsedAssign = assignTicketBodySchema.safeParse(req.body ?? {});
      if (!parsedAssign.success) {
        res.status(400).json({ message: "Technician ID is required" });
        return;
      }
      const { technicianId } = parsedAssign.data;

      const result = await prisma.$transaction(async (tx) => {
        const ticket = await tx.ticket.findFirst({
          where: {
            id: ticketId,
            organisationId: auth.organisationId,
          },
        });

        if (!ticket) {
          return { type: "NOT_FOUND" as const };
        }

        if (ticket.status === TicketStatus.ASSIGNED) {
          return { type: "CONFLICT" as const };
        }

        if (ticket.status !== TicketStatus.TRIAGED) {
          return { type: "INVALID_STATUS" as const };
        }

        const technician = await tx.technicianProfile.findFirst({
          where: {
            userId: technicianId,
            organisationId: auth.organisationId,
            availability: true,
            user: {
              role: UserRole.TECHNICIAN,
            },
          },
          include: {
            user: {
              select: { id: true, name: true },
            },
          },
        });

        if (!technician) {
          return { type: "TECHNICIAN_NOT_FOUND" as const };
        }

        const coverage = await tx.technicianPropertyCoverage.findFirst({
          where: {
            organisationId: auth.organisationId,
            technicianProfileId: technician.id,
            propertyId: ticket.propertyId,
          },
        });

        if (!coverage) {
          return { type: "COVERAGE_MISSING" as const };
        }

        if (ticket.requiredSkillId) {
          const skillMatch = await tx.technicianSkill.findFirst({
            where: {
              organisationId: auth.organisationId,
              technicianProfileId: technician.id,
              skillId: ticket.requiredSkillId,
            },
          });

          if (!skillMatch) {
            return { type: "SKILL_MISSING" as const };
          }
        }

        const update = await tx.ticket.updateMany({
          where: {
            id: ticketId,
            organisationId: auth.organisationId,
            status: TicketStatus.TRIAGED,
            assignedToId: null,
          },
          data: {
            assignedToId: technician.userId,
            status: TicketStatus.ASSIGNED,
          },
        });

        if (update.count !== 1) {
          return { type: "CONFLICT" as const };
        }

        await tx.ticketEvent.create({
          data: {
            organisationId: auth.organisationId,
            ticketId,
            actorId: auth.userId,
            fromStatus: TicketStatus.TRIAGED,
            toStatus: TicketStatus.ASSIGNED,
            note: `Ticket assigned to ${technician.user.name}`,
          },
        });

        return {
          type: "SUCCESS" as const,
          technician: technician.user,
          createdById: ticket.createdById,
        };
      });

      if (result.type === "NOT_FOUND") {
        res.status(404).json({ message: "Ticket not found" });
        return;
      }

      if (result.type === "INVALID_STATUS") {
        res.status(400).json({
          message: "Ticket must be TRIAGED before assignment",
        });
        return;
      }

      if (result.type === "TECHNICIAN_NOT_FOUND") {
        res.status(404).json({
          message: "Available technician not found",
        });
        return;
      }

      if (result.type === "COVERAGE_MISSING") {
        res.status(400).json({
          message: "Technician does not cover the ticket's property",
        });
        return;
      }

      if (result.type === "SKILL_MISSING") {
        res.status(400).json({
          message: "Technician lacks the required skill for this ticket",
        });
        return;
      }

      if (result.type === "CONFLICT") {
        res.status(409).json({
          message: "Ticket was already assigned or changed. Please retry.",
        });
        return;
      }

      emitTicketAssigned({
        organisationId: auth.organisationId,
        ticketId,
        createdById: result.createdById,
        assignedToId: result.technician.id,
        status: TicketStatus.ASSIGNED,
        technician: result.technician,
      });

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "TICKET_ASSIGNED",
        entityType: "Ticket",
        entityId: ticketId,
        requestId: getRequestId(req, res),
        metadata: {
          technicianId: result.technician.id,
        },
      });

      res.status(200).json({
        message: "Technician assigned successfully",
        technician: result.technician,
      });
    } catch (error) {
      console.error("Technician assignment error:", error);
      res.status(500).json({
        message: "Technician assignment failed",
      });
    }
  }
);


router.patch(
  "/tickets/:id/status",
  authenticate,
  requireRole(
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TECHNICIAN,
    UserRole.RESIDENT
  ),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth;
      const ticketId = req.params.id;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      const parsedStatus = updateStatusBodySchema.safeParse(req.body ?? {});
      if (!parsedStatus.success) {
        const firstPath = parsedStatus.error.issues[0]?.path[0];
        if (firstPath === "note") {
          res.status(400).json({ message: "Invalid status note" });
          return;
        }
        res.status(400).json({ message: "Invalid ticket status" });
        return;
      }
      const { status, note } = parsedStatus.data;

      if (note !== undefined && typeof note !== "string") {
        res.status(400).json({ message: "Invalid status note" });
        return;
      }

      if (
        auth.role === UserRole.RESIDENT &&
        status !== TicketStatus.IN_PROGRESS
      ) {
        res.status(403).json({
          message: "Insufficient permissions for this status update",
        });
        return;
      }

      const result = await prisma.$transaction(async (tx) => {
        const ticket = await tx.ticket.findFirst({
          where: { id: ticketId, organisationId: auth.organisationId },
        });

        if (!ticket) {
          return { type: "NOT_FOUND" as const };
        }

        if (
          auth.role === UserRole.RESIDENT &&
          ticket.createdById !== auth.userId
        ) {
          return {
            type: "FORBIDDEN" as const,
            message: "Residents can only reopen tickets they created",
          };
        }

        const nextStatus = status as TicketStatus;
        if (!allowedTransitions[ticket.status].includes(nextStatus)) {
          return { type: "INVALID_TRANSITION" as const };
        }

        const isReopen =
          ticket.status === TicketStatus.RESOLVED &&
          nextStatus === TicketStatus.IN_PROGRESS;

        const workStatuses: TicketStatus[] = [
          TicketStatus.IN_PROGRESS,
          TicketStatus.ON_HOLD,
          TicketStatus.RESOLVED,
        ];
        const isWorkTransition = !isReopen && workStatuses.includes(nextStatus);

        if (auth.role === UserRole.RESIDENT) {
          if (!isReopen) {
            return {
              type: "FORBIDDEN" as const,
              message: "Residents can only reopen resolved tickets",
            };
          }
        } else if (auth.role === UserRole.TECHNICIAN) {
          if (isReopen) {
            return {
              type: "FORBIDDEN" as const,
              message: "Technicians cannot reopen resolved tickets",
            };
          }

          if (ticket.assignedToId !== auth.userId) {
            return {
              type: "FORBIDDEN" as const,
              message: "Technicians can only update status on tickets assigned to them",
            };
          }

          if (!isWorkTransition) {
            return {
              type: "FORBIDDEN" as const,
              message: "Technicians cannot perform this status transition",
            };
          }
        } else if (auth.role === UserRole.MANAGER) {
          if (isWorkTransition) {
            return {
              type: "FORBIDDEN" as const,
              message: "Managers cannot perform administrative overrides on technician work transitions",
            };
          }
        }

        if (isReopen) {
          const reopenWindowHours = getReopenWindowHours();
          if (!ticket.resolvedAt) {
            return {
              type: "REOPEN_INVALID" as const,
              message: "Ticket cannot be reopened without a resolved timestamp",
            };
          }

          const windowMs = reopenWindowHours * 60 * 60 * 1000;
          const elapsedMs = Date.now() - ticket.resolvedAt.getTime();
          if (elapsedMs > windowMs) {
            return {
              type: "REOPEN_INVALID" as const,
              message: "Ticket reopen window has expired",
            };
          }
        }
        // Require a follow-up temperature check before closing
        // a temperature-controlled ticket.
        if (
          nextStatus === TicketStatus.CLOSED &&
          ticket.isTemperatureControlled
        ) {
          const followUpCheck = await tx.ticketComment.findFirst({
            where: {
              organisationId: auth.organisationId,
              ticketId: ticket.id,
              isFollowUpCheck: true,
              temperatureReading: { not: null },
            },
            select: { id: true },
          });

          if (!followUpCheck) {
            return { type: "TEMPERATURE_CHECK_REQUIRED" as const };
          }
        }

        const updateData: {
          status: TicketStatus;
          resolvedAt?: Date | null;
          closedAt?: Date;
        } = { status: nextStatus };

        if (isReopen) {
          updateData.resolvedAt = null;
        } else if (nextStatus === TicketStatus.RESOLVED) {
          updateData.resolvedAt = new Date();
        } else if (nextStatus === TicketStatus.CLOSED) {
          updateData.closedAt = new Date();
        }

        const update = await tx.ticket.updateMany({
          where: {
            id: ticketId,
            organisationId: auth.organisationId,
            status: ticket.status,
            ...(isReopen ? { resolvedAt: ticket.resolvedAt } : {}),
          },
          data: updateData,
        });

        if (update.count !== 1) {
          return { type: "CONFLICT" as const };
        }

        await tx.ticketEvent.create({
          data: {
            organisationId: auth.organisationId,
            ticketId,
            actorId: auth.userId,
            fromStatus: ticket.status,
            toStatus: nextStatus,
            note:
              note?.trim() ||
              (isReopen ? "Ticket reopened" : "Ticket status updated"),
          },
        });

        return {
          type: "SUCCESS" as const,
          fromStatus: ticket.status,
          toStatus: nextStatus,
          createdById: ticket.createdById,
          assignedToId: ticket.assignedToId,
        };
      });

      if (result.type === "NOT_FOUND") {
        res.status(404).json({ message: "Ticket not found" });
        return;
      }

      if (result.type === "INVALID_TRANSITION") {
        res.status(400).json({ message: "Invalid ticket status transition" });
        return;
      }
      if (result.type === "TEMPERATURE_CHECK_REQUIRED") {
        res.status(400).json({
          message:
            "A follow-up temperature check with a temperature reading is required before closing this ticket",
        });
        return;
      }


      if (result.type === "REOPEN_INVALID") {
        res.status(400).json({ message: result.message });
        return;
      }

      if (result.type === "FORBIDDEN") {
        res.status(403).json({ message: result.message });
        return;
      }

      if (result.type === "CONFLICT") {
        res.status(409).json({ message: "Ticket status changed. Please retry." });
        return;
      }

      emitTicketStatusUpdated({
        organisationId: auth.organisationId,
        ticketId,
        createdById: result.createdById,
        assignedToId: result.assignedToId,
        fromStatus: result.fromStatus,
        toStatus: result.toStatus,
        actorId: auth.userId,
        note: note?.trim(),
      });

      if (
        auth.role === UserRole.ADMIN ||
        auth.role === UserRole.MANAGER
      ) {
        await recordAuditLog({
          organisationId: auth.organisationId,
          actorId: auth.userId,
          actorRole: auth.role,
          action: "TICKET_STATUS_UPDATED",
          entityType: "Ticket",
          entityId: ticketId,
          requestId: getRequestId(req, res),
          metadata: {
            fromStatus: result.fromStatus,
            toStatus: result.toStatus,
          },
        });
      }

      res.status(200).json({
        message: "Ticket status updated successfully",
        status: status,
      });
    } catch (error) {
      if (error instanceof InvalidTicketConfigError) {
        console.error("Ticket reopen configuration error:", error.message);
        res.status(500).json({ message: "Ticket reopen configuration is invalid" });
        return;
      }
      console.error("Ticket status update error:", error);
      res.status(500).json({ message: "Ticket status update failed" });
    }
  }
);
export default router;
