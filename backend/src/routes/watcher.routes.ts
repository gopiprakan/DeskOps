
import { Router } from "express";
import { prisma } from "../config/prisma";
import { authenticate } from "../middleware/auth.middleware";
import type { AuthUser } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";

const router = Router();

type TicketAccess = {
    id: string;
    createdById: string;
    assignedToId: string | null;
};

function canAccessTicket(auth: AuthUser, ticket: TicketAccess): boolean {
    switch (auth.role) {
        case "RESIDENT":
            return ticket.createdById === auth.userId;

        case "TECHNICIAN":
            return ticket.assignedToId === auth.userId;

        case "ADMIN":
        case "MANAGER":
            return true;

        default:
            return false;
    }
}

async function findTicket(ticketId: string, auth: AuthUser) {
    return prisma.ticket.findFirst({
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
}

// POST: Subscribe the authenticated user to a ticket
router.post("/tickets/:id/watchers", authenticate, idempotencyMiddleware, async (req, res) => {
    try {
        const auth = res.locals.auth as AuthUser;
        const ticketId = req.params.id;

        if (typeof ticketId !== "string" || !ticketId.trim()) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const ticket = await findTicket(ticketId, auth);

        if (!ticket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        if (!canAccessTicket(auth, ticket)) {
            return res.status(403).json({
                message: "You are not authorised to access this ticket",
            });
        }

        const watcher = await prisma.watcher.create({
            data: {
                organisationId: auth.organisationId,
                ticketId: ticket.id,
                userId: auth.userId,
            },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        role: true,
                    },
                },
            },
        });

        return res.status(201).json({
            message: "You are now watching this ticket",
            watcher,
        });
    } catch (error) {
        if (
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "P2002"
        ) {
            return res.status(409).json({
                message: "You are already watching this ticket",
            });
        }

        console.error("Add watcher error:", error);
        return res.status(500).json({
            message: "Failed to add watcher",
        });
    }
});

// GET: List watchers of a ticket
router.get("/tickets/:id/watchers", authenticate, async (req, res) => {
    try {
        const auth = res.locals.auth as AuthUser;
        const ticketId = req.params.id;

        if (typeof ticketId !== "string" || !ticketId.trim()) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const ticket = await findTicket(ticketId, auth);

        if (!ticket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        if (!canAccessTicket(auth, ticket)) {
            return res.status(403).json({
                message: "You are not authorised to access this ticket",
            });
        }

        const watchers = await prisma.watcher.findMany({
            where: {
                organisationId: auth.organisationId,
                ticketId: ticket.id,
            },
            orderBy: {
                createdAt: "asc",
            },
            include: {
                user: {
                    select: {
                        id: true,
                        name: true,
                        role: true,
                    },
                },
            },
        });

        return res.status(200).json({
            message: "Watchers retrieved successfully",
            count: watchers.length,
            watchers,
        });
    } catch (error) {
        console.error("Get watchers error:", error);
        return res.status(500).json({
            message: "Failed to retrieve watchers",
        });
    }
});

// DELETE: Unsubscribe the authenticated user from a ticket
router.delete("/tickets/:id/watchers", authenticate, async (req, res) => {
    try {
        const auth = res.locals.auth as AuthUser;
        const ticketId = req.params.id;

        if (typeof ticketId !== "string" || !ticketId.trim()) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const ticket = await findTicket(ticketId, auth);

        if (!ticket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        if (!canAccessTicket(auth, ticket)) {
            return res.status(403).json({
                message: "You are not authorised to access this ticket",
            });
        }

        const result = await prisma.watcher.deleteMany({
            where: {
                organisationId: auth.organisationId,
                ticketId: ticket.id,
                userId: auth.userId,
            },
        });

        if (result.count === 0) {
            return res.status(404).json({
                message: "You are not watching this ticket",
            });
        }

        return res.status(200).json({
            message: "You have stopped watching this ticket",
        });
    } catch (error) {
        console.error("Remove watcher error:", error);
        return res.status(500).json({
            message: "Failed to remove watcher",
        });
    }
});

export default router;
