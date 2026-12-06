

import { Router } from "express";
import { CommentVisibility } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { authenticate } from "../middleware/auth.middleware";
import type { AuthUser } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";
import { emitCommentCreated } from "../realtime/socket";

const router = Router();

const createCommentSchema = z.object({
    body: z.string().trim().min(1).max(5000),
    visibility: z.nativeEnum(CommentVisibility).optional(),
    temperatureReading: z
        .number()
        .refine((v) => Number.isFinite(v) && v >= -9999.99 && v <= 9999.99, {
            message: "Invalid temperature reading",
        })
        .nullable()
        .optional(),
    isFollowUpCheck: z.boolean().optional(),
});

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

// POST: Add a comment to a ticket
router.post("/tickets/:id/comments", authenticate, idempotencyMiddleware, async (req, res) => {
    try {
        const auth = res.locals.auth as AuthUser;
        const ticketId = Array.isArray(req.params.id)
            ? req.params.id[0]
            : req.params.id;

        if (!ticketId || !ticketId.trim()) {
            return res.status(400).json({ message: "Invalid ticket ID" });
        }

        const ticket = await findTicket(ticketId, auth);

        if (!ticket) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        if (!canAccessTicket(auth, ticket)) {
            return res.status(404).json({ message: "Ticket not found" });
        }

        const parsed = createCommentSchema.safeParse(req.body ?? {});
        if (!parsed.success) {
            const firstPath = parsed.error.issues[0]?.path[0];
            if (firstPath === "visibility") {
                return res.status(400).json({ message: "Invalid comment visibility" });
            }
            if (firstPath === "temperatureReading") {
                return res.status(400).json({ message: "Invalid temperature reading" });
            }
            return res.status(400).json({ message: "Comment must contain 1 to 5000 characters" });
        }

        const visibility = parsed.data.visibility ?? CommentVisibility.PUBLIC;
        const body = parsed.data.body;
        const temperatureReading = parsed.data.temperatureReading;
        const isFollowUpCheck = parsed.data.isFollowUpCheck ?? false;

        if (isFollowUpCheck && auth.role === "RESIDENT") {
            return res.status(403).json({
                message: "Only staff can submit follow-up temperature checks",
            });
        }

        if (isFollowUpCheck && temperatureReading == null) {
            return res.status(400).json({
                message: "A temperature reading is required for follow-up checks",
            });
        }

        if (auth.role === "RESIDENT" && visibility !== CommentVisibility.PUBLIC) {
            return res.status(403).json({ message: "Residents can only add public comments" });
        }

        const comment = await prisma.ticketComment.create({
            data: {
                organisationId: auth.organisationId,
                ticketId: ticket.id,
                authorId: auth.userId,
                visibility,
                body: body.trim(),
                temperatureReading: temperatureReading ?? null,
                isFollowUpCheck,
            },
            include: { author: { select: { id: true, name: true, role: true } } },
        });

        emitCommentCreated({
            organisationId: auth.organisationId,
            ticketId: ticket.id,
            createdById: ticket.createdById,
            assignedToId: ticket.assignedToId,
            comment,
        });

        return res.status(201).json({
            message: "Comment added successfully",
            comment,
        });
    } catch (error) {
        console.error("Error creating comment:", error);
        return res.status(500).json({ message: "Failed to create comment" });
    }
});

// GET: Retrieve comments for a ticket
router.get("/tickets/:id/comments", authenticate, async (req, res) => {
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
            return res.status(404).json({ message: "Ticket not found" });
        }

        const comments = await prisma.ticketComment.findMany({
            where: {
                organisationId: auth.organisationId,
                ticketId: ticket.id,
                ...(auth.role === "RESIDENT"
                    ? { visibility: CommentVisibility.PUBLIC }
                    : {}),
            },
            orderBy: { createdAt: "asc" },
            include: {
                author: {
                    select: {
                        id: true,
                        name: true,
                        role: true,
                    },
                },
            },
        });

        return res.status(200).json({
            message: "Comments retrieved successfully",
            count: comments.length,
            comments,
        });
    } catch (error) {
        console.error("Error retrieving comments:", error);
        return res.status(500).json({ message: "Failed to retrieve comments" });
    }
});

export default router;
