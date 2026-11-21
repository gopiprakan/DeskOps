
import { Router, Request, Response } from "express";
import { TicketPriority, TicketStatus } from "@prisma/client";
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

export default router;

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
  "/tickets/:id/status",
  authenticate,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth;
      const ticketId = req.params.id;

if (typeof ticketId !== "string" || !ticketId.trim()) {
  res.status(400).json({ message: "Invalid ticket ID" });
  return;
}
      const { status, note } = req.body;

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

      const nextStatus = status as TicketStatus;

      const result = await prisma.$transaction(async (tx) => {
        const existing = await tx.ticket.findFirst({
          where: {
            id: ticketId,
            organisationId: auth.organisationId,
          },
        });

        if (!existing) {
          return { type: "NOT_FOUND" as const };
        }

        if (!allowedTransitions[existing.status].includes(nextStatus)) {
          return {
            type: "INVALID_TRANSITION" as const,
            currentStatus: existing.status,
          };
        }

        const update = await tx.ticket.updateMany({
          where: {
            id: ticketId,
            organisationId: auth.organisationId,
            status: existing.status,
          },
          data: {
            status: nextStatus,
            ...(nextStatus === TicketStatus.RESOLVED
              ? { resolvedAt: new Date() }
              : {}),
            ...(nextStatus === TicketStatus.CLOSED
              ? { closedAt: new Date() }
              : {}),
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
            fromStatus: existing.status,
            toStatus: nextStatus,
            note: note?.trim() || `Status changed to ${nextStatus}`,
          },
        });

        const updatedTicket = await tx.ticket.findFirst({
          where: {
            id: ticketId,
            organisationId: auth.organisationId,
          },
        });

        return { type: "SUCCESS" as const, ticket: updatedTicket };
      });

      if (result.type === "NOT_FOUND") {
        res.status(404).json({ message: "Ticket not found" });
        return;
      }

      if (result.type === "INVALID_TRANSITION") {
        res.status(400).json({
          message: "This status transition is not allowed",
          currentStatus: result.currentStatus,
          requestedStatus: nextStatus,
        });
        return;
      }

      if (result.type === "CONFLICT") {
        res.status(409).json({
          message: "Ticket status was changed by another request. Please retry.",
        });
        return;
      }

      res.status(200).json({
        message: "Ticket status updated successfully",
        ticket: result.ticket,
      });
    } catch (error) {
      console.error("Ticket status update error:", error);
      res.status(500).json({
        message: "Ticket status update failed",
      });
    }
  }
);

