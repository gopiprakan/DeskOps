
import { Router, Request, Response } from "express";
import { TicketPriority, TicketStatus, UserRole } from "@prisma/client";
import { prisma } from "../config/prisma";
import {
  getReopenWindowHours,
  InvalidTicketConfigError,
} from "../config/ticket-lifecycle";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";
import {
  emitTicketAssigned,
  emitTicketCreated,
  emitTicketStatusUpdated,
} from "../realtime/socket";

const router = Router();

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
  async (req: Request, res: Response) => {
    try {
      const { propertyId, unitId, residentId, requiredSkillId, title, description,
        priority, isTemperatureControlled, temperatureZone,
        temperatureReading } = req.body;

      const auth = res.locals.auth;

      if (
        typeof propertyId !== "string" ||
        typeof unitId !== "string" ||
        typeof title !== "string" ||
        typeof description !== "string" ||
        !title.trim() ||
        !description.trim()
      ) {
        res.status(400).json({ message: "Required ticket fields are missing" });
        return;
      }

      const selectedPriority = priority ?? "MEDIUM";

      if (!Object.values(TicketPriority).includes(selectedPriority)) {
        res.status(400).json({ message: "Invalid ticket priority" });
        return;
      }

      if (
        residentId !== undefined &&
        residentId !== null &&
        typeof residentId !== "string"
      ) {
        res.status(400).json({ message: "Invalid resident ID" });
        return;
      }

      if (
        requiredSkillId !== undefined &&
        requiredSkillId !== null &&
        (typeof requiredSkillId !== "string" || !requiredSkillId.trim())
      ) {
        res.status(400).json({ message: "Invalid required skill ID" });
        return;
      }

      const trimmedRequiredSkillId =
        typeof requiredSkillId === "string" ? requiredSkillId.trim() : null;

      if (
        isTemperatureControlled !== undefined &&
        typeof isTemperatureControlled !== "boolean"
      ) {
        res.status(400).json({ message: "Invalid temperature control value" });
        return;
      }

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
        (temperatureReading === undefined ||
          temperatureReading === null ||
          typeof temperatureReading !== "number" ||
          !Number.isFinite(temperatureReading) ||
          temperatureReading < -9999.99 ||
          temperatureReading > 9999.99)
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
            temperatureZone: temperatureControlled ? temperatureZone.trim() : null,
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
      const status = req.query.status;

      if (
        status !== undefined &&
        (typeof status !== "string" ||
          !Object.values(TicketStatus).includes(status as TicketStatus))
      ) {
        res.status(400).json({ message: "Invalid ticket status" });
        return;
      }

      const roleFilter: Record<string, any> = {};
      if (auth.role === UserRole.RESIDENT) {
        roleFilter.createdById = auth.userId;
      } else if (auth.role === UserRole.TECHNICIAN) {
        roleFilter.assignedToId = auth.userId;
      }

      const tickets = await prisma.ticket.findMany({
        where: {
          organisationId: auth.organisationId,
          ...roleFilter,
          ...(typeof status === "string"
            ? { status: status as TicketStatus }
            : {}),
        },
        orderBy: {
          createdAt: "desc",
        },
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

      res.status(200).json({
        message: "Tickets retrieved successfully",
        count: tickets.length,
        tickets,
      });
    } catch (error) {
      console.error("Ticket listing error:", error);
      res.status(500).json({ message: "Ticket listing failed" });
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
      const { technicianId } = req.body;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      if (typeof technicianId !== "string" || !technicianId.trim()) {
        res.status(400).json({ message: "Technician ID is required" });
        return;
      }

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
      const { status, note } = req.body;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      if (
        typeof status !== "string" ||
        !Object.values(TicketStatus).includes(status as TicketStatus)
      ) {
        res.status(400).json({ message: "Invalid ticket status" });
        return;
      }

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