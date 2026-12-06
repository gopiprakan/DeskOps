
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
    watcherCreate: vi.fn(),
    watcherFindMany: vi.fn(),
    watcherDeleteMany: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
    prisma: {
        ticket: {
            findFirst: mocks.ticketFindFirst,
        },
        watcher: {
            create: mocks.watcherCreate,
            findMany: mocks.watcherFindMany,
            deleteMany: mocks.watcherDeleteMany,
        },
    },
}));

import app from "../app";

const SECRET = "watchers-test-secret";

const ticket = {
    id: "ticket-1",
    createdById: "resident-1",
    assignedToId: "technician-1",
};

function token(
    role: string,
    userId: string,
    organisationId = "org-1",
) {
    return jwt.sign(
        { organisationId, role },
        SECRET,
        { subject: userId, algorithm: "HS256" },
    );
}

function authHeader(role: string, userId: string) {
    return `Bearer ${token(role, userId)}`;
}

describe("Ticket Watchers API", () => {
    beforeEach(() => {
        process.env.JWT_ACCESS_SECRET = SECRET;
        vi.clearAllMocks();

        mocks.ticketFindFirst.mockResolvedValue(ticket);

        mocks.watcherCreate.mockResolvedValue({
            organisationId: "org-1",
            ticketId: "ticket-1",
            userId: "resident-1",
            user: {
                id: "resident-1",
                name: "Test Resident",
                role: "RESIDENT",
            },
        });

        mocks.watcherFindMany.mockResolvedValue([]);

        mocks.watcherDeleteMany.mockResolvedValue({ count: 1 });
    });

    describe("POST /api/v1/tickets/:id/watchers", () => {
        it("allows a resident to subscribe to their own ticket", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-1"));

            expect(response.status).toBe(201);

            expect(mocks.watcherCreate).toHaveBeenCalledWith(
                expect.objectContaining({
                    data: {
                        organisationId: "org-1",
                        ticketId: "ticket-1",
                        userId: "resident-1",
                    },
                }),
            );
        });

        it("allows an assigned technician to subscribe", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("TECHNICIAN", "technician-1"));

            expect(response.status).toBe(201);
        });

        it("does not allow a resident to subscribe to another resident's ticket", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-2"));

            expect(response.status).toBe(403);
            expect(mocks.watcherCreate).not.toHaveBeenCalled();
        });

        it("returns 404 for tickets in another organisation", async () => {
            mocks.ticketFindFirst.mockResolvedValue(null);

            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/watchers")
                .set(
                    "Authorization",
                    `Bearer ${token("ADMIN", "admin-1", "org-2")}`,
                );

            expect(response.status).toBe(404);
            expect(mocks.watcherCreate).not.toHaveBeenCalled();
        });

        it("returns 409 for duplicate subscriptions", async () => {
            mocks.watcherCreate.mockRejectedValue({ code: "P2002" });

            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-1"));

            expect(response.status).toBe(409);
        });

        it("rejects unauthenticated requests", async () => {
            const response = await request(app)
                .post("/api/v1/tickets/ticket-1/watchers");

            expect(response.status).toBe(401);
        });
    });

    describe("GET /api/v1/tickets/:id/watchers", () => {
        it("allows an authorised user to retrieve watchers", async () => {
            const response = await request(app)
                .get("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-1"));

            expect(response.status).toBe(200);

            expect(mocks.watcherFindMany).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: {
                        organisationId: "org-1",
                        ticketId: "ticket-1",
                    },
                }),
            );
        });

        it("denies access to an unauthorised resident", async () => {
            const response = await request(app)
                .get("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-2"));

            expect(response.status).toBe(403);
            expect(mocks.watcherFindMany).not.toHaveBeenCalled();
        });
    });

    describe("DELETE /api/v1/tickets/:id/watchers", () => {
        it("allows a user to unsubscribe themselves", async () => {
            const response = await request(app)
                .delete("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-1"));

            expect(response.status).toBe(200);

            expect(mocks.watcherDeleteMany).toHaveBeenCalledWith({
                where: {
                    organisationId: "org-1",
                    ticketId: "ticket-1",
                    userId: "resident-1",
                },
            });
        });

        it("returns 404 when the user is not watching the ticket", async () => {
            mocks.watcherDeleteMany.mockResolvedValue({ count: 0 });

            const response = await request(app)
                .delete("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-1"));

            expect(response.status).toBe(404);
        });

        it("does not allow a resident to unsubscribe from another resident's ticket", async () => {
            const response = await request(app)
                .delete("/api/v1/tickets/ticket-1/watchers")
                .set("Authorization", authHeader("RESIDENT", "resident-2"));

            expect(response.status).toBe(403);
            expect(mocks.watcherDeleteMany).not.toHaveBeenCalled();
        });
    });
});
