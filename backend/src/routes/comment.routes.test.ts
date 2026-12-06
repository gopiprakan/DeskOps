
import {
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";

const mocks = vi.hoisted(() => ({
    ticketFindFirst: vi.fn(),
    commentCreate: vi.fn(),
    commentFindMany: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
    prisma: {
        ticket: {
            findFirst: mocks.ticketFindFirst,
        },
        ticketComment: {
            create: mocks.commentCreate,
            findMany: mocks.commentFindMany,
        },
    },
}));

import app from "../app";

const SECRET = "comments-test-secret";

const ticket = {
    id: "ticket-1",
    createdById: "resident-1",
    assignedToId: "technician-1",
};

function token(role: string, userId: string, organisationId = "org-1") {
    return jwt.sign(
        { organisationId, role },
        SECRET,
        {
            subject: userId,
            algorithm: "HS256",
        }
    );
}

function authenticatedAs(role: string, userId: string) {
    return `Bearer ${token(role, userId)}`;
}

describe("Comments API authorization", () => {
    beforeEach(() => {
        process.env.JWT_ACCESS_SECRET = SECRET;

        vi.clearAllMocks();

        mocks.ticketFindFirst.mockResolvedValue(ticket);

        mocks.commentCreate.mockResolvedValue({
            id: "comment-1",
            organisationId: "org-1",
            ticketId: "ticket-1",
            authorId: "resident-1",
            visibility: "PUBLIC",
            body: "Test comment",
            temperatureReading: null,
        });

        mocks.commentFindMany.mockResolvedValue([]);
    });

    describe("POST /api/v1/tickets/:id/comments", () => {
        it("allows a resident to add a public comment to their own ticket", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("RESIDENT", "resident-1"))
                .send({
                    body: "The issue is still present",
                    visibility: "PUBLIC",
                });

            expect(response.status).toBe(201);

            expect(mocks.commentCreate).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    organisationId: "org-1",
                    ticketId: "ticket-1",
                    authorId: "resident-1",
                    visibility: "PUBLIC",
                    body: "The issue is still present",
                }),
                include: expect.any(Object),
            });
        });

        it("does not allow a resident to comment on another resident's ticket", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("RESIDENT", "resident-2"))
                .send({
                    body: "Unauthorized comment",
                    visibility: "PUBLIC",
                });

            expect(response.status).toBe(404);
            expect(mocks.commentCreate).not.toHaveBeenCalled();
        });

        it("does not allow residents to add internal comments", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("RESIDENT", "resident-1"))
                .send({
                    body: "Internal comment",
                    visibility: "INTERNAL",
                });

            expect(response.status).toBe(403);
            expect(mocks.commentCreate).not.toHaveBeenCalled();
        });

        it("uses the authenticated user as author instead of a supplied userId", async () => {
            await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("RESIDENT", "resident-1"))
                .send({
                    body: "Test comment",
                    visibility: "PUBLIC",
                    userId: "attacker-id",
                });

            expect(mocks.commentCreate).toHaveBeenCalledWith({
                data: expect.objectContaining({
                    authorId: "resident-1",
                }),
                include: expect.any(Object),
            });
        });

        it("allows an assigned technician to add an internal comment", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("TECHNICIAN", "technician-1"))
                .send({
                    body: "Technician investigation",
                    visibility: "INTERNAL",
                });

            expect(response.status).toBe(201);
        });

        it("denies an unassigned technician access to the ticket", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("TECHNICIAN", "technician-2"))
                .send({
                    body: "Unauthorized",
                    visibility: "PUBLIC",
                });

            expect(response.status).toBe(404);
            expect(mocks.commentCreate).not.toHaveBeenCalled();
        });

        it.each(["ADMIN", "MANAGER"])(
            "allows %s to add internal comments within their organisation",
            async (role) => {
                const response = await request(app)
                    .post("/api/v1/tickets/ticket-1/comments")
                    .set("Authorization", authenticatedAs(role, "staff-1"))
                    .send({
                        body: "Staff internal note",
                        visibility: "INTERNAL",
                    });

                expect(response.status).toBe(201);
            }
        );

        it("returns 404 when the ticket is outside the user's organisation", async () => {
            mocks.ticketFindFirst.mockResolvedValue(null);

            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/comments")
                .set(
                    "Authorization",
                    `Bearer ${token("ADMIN", "admin-1", "org-2")}`
                )
                .send({
                    body: "Cross-tenant attempt",
                    visibility: "PUBLIC",
                });

            expect(response.status).toBe(404);
            expect(mocks.commentCreate).not.toHaveBeenCalled();

            expect(mocks.ticketFindFirst).toHaveBeenCalledWith({
                where: {
                    id: "ticket-1",
                    organisationId: "org-2",
                },
                select: {
                    id: true,
                    createdById: true,
                    assignedToId: true,
                },
            });
        });
    });

    describe("GET /api/v1/tickets/:id/comments", () => {
        it("returns only public comments to residents", async () => {
            const response = await request(app)
                .get("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("RESIDENT", "resident-1"));

            expect(response.status).toBe(200);

            expect(mocks.commentFindMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: {
                        organisationId: "org-1",
                        ticketId: "ticket-1",
                        visibility: "PUBLIC",
                    },
                })
            );
        });

        it("allows an assigned technician to retrieve comments", async () => {
            const response = await request(app)
                .get("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("TECHNICIAN", "technician-1"));

            expect(response.status).toBe(200);
        });

        it("denies an unassigned technician access to comments", async () => {
            const response = await request(app)
                .get("/api/v1/tickets/ticket-1/comments")
                .set("Authorization", authenticatedAs("TECHNICIAN", "technician-2"));

            expect(response.status).toBe(404);
            expect(mocks.commentFindMany).not.toHaveBeenCalled();
        });

        it("returns 404 for a ticket in another organisation", async () => {
            mocks.ticketFindFirst.mockResolvedValue(null);

            const response = await request(app)
                .get("/api/v1/tickets/ticket-1/comments")
                .set(
                    "Authorization",
                    `Bearer ${token("ADMIN", "admin-1", "org-2")}`
                );

            expect(response.status).toBe(404);
            expect(mocks.commentFindMany).not.toHaveBeenCalled();
        });
    });
});
