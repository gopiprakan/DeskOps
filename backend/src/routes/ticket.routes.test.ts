import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { TicketStatus } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  createEvent: vi.fn(),
}));

vi.mock("../middleware/auth.middleware", () => ({
  authenticate: (_req: any, res: any, next: any) => {
    res.locals.auth = {
      userId: "admin-1",
      organisationId: "org-1",
      role: "ADMIN",
    };
    next();
  },
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    $transaction: async (callback: any) =>
      callback({
        ticket: {
          findFirst: mocks.findFirst,
          updateMany: mocks.updateMany,
        },
        ticketEvent: {
          create: mocks.createEvent,
        },
      }),
  },
}));

import ticketRoutes from "./ticket.routes";

const app = express();
app.use(express.json());
app.use("/api/v1", ticketRoutes);

const endpoint = "/api/v1/tickets/ticket-1/status";

describe("Ticket status API", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("moves NEW to TRIAGED and records an event", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "ticket-1",
      status: TicketStatus.NEW,
    });
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.createEvent.mockResolvedValue({});

    const res = await request(app)
      .patch(endpoint)
      .send({ status: "TRIAGED" });

    expect(res.status).toBe(200);
    expect(res.body.status).toBe("TRIAGED");

    expect(mocks.updateMany).toHaveBeenCalledWith({
      where: {
        id: "ticket-1",
        organisationId: "org-1",
        status: TicketStatus.NEW,
      },
      data: { status: TicketStatus.TRIAGED },
    });

    expect(mocks.createEvent).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organisationId: "org-1",
        ticketId: "ticket-1",
        actorId: "admin-1",
        fromStatus: TicketStatus.NEW,
        toStatus: TicketStatus.TRIAGED,
      }),
    });
  });

  it("rejects direct ASSIGNED status", async () => {
    const res = await request(app)
      .patch(endpoint)
      .send({ status: "ASSIGNED" });

    expect(res.status).toBe(400);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });

  it("rejects NEW to CLOSED", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "ticket-1",
      status: TicketStatus.NEW,
    });

    const res = await request(app)
      .patch(endpoint)
      .send({ status: "CLOSED" });

    expect(res.status).toBe(400);
    expect(mocks.updateMany).not.toHaveBeenCalled();
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });

  it("scopes the ticket lookup to the user's organisation", async () => {
    mocks.findFirst.mockResolvedValue(null);

    const res = await request(app)
      .patch(endpoint)
      .send({ status: "TRIAGED" });

    expect(res.status).toBe(404);
    expect(mocks.findFirst).toHaveBeenCalledWith({
      where: {
        id: "ticket-1",
        organisationId: "org-1",
      },
    });
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("returns 409 if another request changed the ticket", async () => {
    mocks.findFirst.mockResolvedValue({
      id: "ticket-1",
      status: TicketStatus.NEW,
    });
    mocks.updateMany.mockResolvedValue({ count: 0 });

    const res = await request(app)
      .patch(endpoint)
      .send({ status: "TRIAGED" });

    expect(res.status).toBe(409);
    expect(mocks.createEvent).not.toHaveBeenCalled();
  });
});