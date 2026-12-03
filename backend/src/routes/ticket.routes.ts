
import { Router, Request, Response } from "express";
import {
  TicketPriority,
  TicketStatus,
  UserRole,
  CommentVisibility
} from "@prisma/client";;
import { prisma } from "../config/prisma";
import { authenticate } from "../middleware/auth.middleware";

const router = Router();

router.post(
  "/tickets",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const { propertyId, unitId, residentId, title, description,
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

      const ticket = await prisma.$transaction(async (tx) => {
        const created = await tx.ticket.create({
          data: {
            organisationId: auth.organisationId,
            propertyId,
            unitId,
            residentId: residentId || null,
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

      const tickets = await prisma.ticket.findMany({
        where: {
          organisationId: auth.organisationId,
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

const allowedTransitions: Record<TicketStatus, TicketStatus[]> = {
  NEW: [TicketStatus.TRIAGED],
  TRIAGED: [TicketStatus.ASSIGNED],
  ASSIGNED: [TicketStatus.IN_PROGRESS],
  IN_PROGRESS: [TicketStatus.ON_HOLD, TicketStatus.RESOLVED],
  ON_HOLD: [TicketStatus.IN_PROGRESS],
  RESOLVED: [TicketStatus.CLOSED],
  CLOSED: [],
};

router.patch(
  "/tickets/:id/assign",
  authenticate,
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

      if (result.type === "CONFLICT") {
        res.status(409).json({
          message: "Ticket was already assigned or changed. Please retry.",
        });
        return;
      }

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

router.post(
  "/tickets/:id/comments",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth;
      const ticketId = req.params.id;
      const { body, visibility = "PUBLIC" } = req.body ?? {};

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({ message: "Invalid ticket ID" });
        return;
      }

      if (
        typeof body !== "string" ||
        !body.trim() ||
        body.length > 5000
      ) {
        res.status(400).json({
          message: "Comment must contain 1 to 5000 characters"
        });
        return;
      }

      if (!Object.values(CommentVisibility).includes(visibility)) {
        res.status(400).json({
          message: "Invalid comment visibility"
        });
        return;
      }

      const isStaff = [
        UserRole.ADMIN,
        UserRole.MANAGER,
        UserRole.TECHNICIAN
      ].includes(auth.role);

      if (!isStaff && auth.role !== UserRole.RESIDENT) {
        res.status(403).json({ message: "Access denied" });
        return;
      }

      if (!isStaff && visibility === CommentVisibility.INTERNAL) {
        res.status(403).json({
          message: "Residents cannot create internal comments"
        });
        return;
      }

      const ticket = await prisma.ticket.findFirst({
        where: {
          id: ticketId,
          organisationId: auth.organisationId,
          ...(auth.role === UserRole.RESIDENT
            ? { createdById: auth.userId }
            : {}),
          ...(auth.role === UserRole.TECHNICIAN
            ? { assignedToId: auth.userId }
            : {})
        }
      });

      if (!ticket) {
        res.status(404).json({ message: "Ticket not found" });
        return;
      }

      const comment = await prisma.ticketComment.create({
        data: {
          organisationId: auth.organisationId,
          ticketId,
          authorId: auth.userId,
          body: body.trim(),
          visibility
        },
        include: {
          author: {
            select: {
              id: true,
              name: true,
              role: true
            }
          }
        }
      });

      res.status(201).json({
        message: "Comment added successfully",
        comment
      });

    } catch (error) {
      console.error("Comment creation error:", error);
      res.status(500).json({
        message: "Comment creation failed"
      });
    }
  }
);


router.get(
  "/tickets/:id/comments",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth;
      const ticketId = req.params.id;

      if (typeof ticketId !== "string" || !ticketId.trim()) {
        res.status(400).json({
          message: "Invalid ticket ID"
        });
        return;
      }

      const isStaff = [
        UserRole.ADMIN,
        UserRole.MANAGER,
        UserRole.TECHNICIAN
      ].includes(auth.role);

      if (!isStaff && auth.role !== UserRole.RESIDENT) {
        res.status(403).json({
          message: "Access denied"
        });
        return;
      }

      const ticket = await prisma.ticket.findFirst({
        where: {
          id: ticketId,
          organisationId: auth.organisationId,
          ...(auth.role === UserRole.RESIDENT
            ? { createdById: auth.userId }
            : {}),
          ...(auth.role === UserRole.TECHNICIAN
            ? { assignedToId: auth.userId }
            : {})
        }
      });

      if (!ticket) {
        res.status(404).json({
          message: "Ticket not found"
        });
        return;
      }

      const comments = await prisma.ticketComment.findMany({
        where: {
          organisationId: auth.organisationId,
          ticketId,
          ...(!isStaff
            ? { visibility: CommentVisibility.PUBLIC }
            : {})
        },
        orderBy: {
          createdAt: "asc"
        },
        include: {
          author: {
            select: {
              id: true,
              name: true,
              role: true
            }
          }
        }
      });

      res.status(200).json({
        message: "Comments retrieved successfully",
        count: comments.length,
        comments
      });

    } catch (error) {
      console.error("Comment retrieval error:", error);
      res.status(500).json({
        message: "Comment retrieval failed"
      });
    }
  }
);

export default router;