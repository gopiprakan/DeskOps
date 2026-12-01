import { beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { TicketPriority, TicketStatus, UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  updateMany: vi.fn(),
  createEvent: vi.fn(),
  ticketFindMany: vi.fn(),
  ticketCreate: vi.fn(),
  unitFindFirst: vi.fn(),
  residentFindFirst: vi.fn(),
  technicianProfileFindFirst: vi.fn(),
  currentAuth: null as null | {
    userId: string;
    organisationId: string;
    role: string;
  },
}));

vi.mock("../middleware/auth.middleware", () => ({
  authenticate: (_req: any, res: any, next: any) => {
    if (!mocks.currentAuth) {
      res.status(401).json({ message: "Authentication token is required" });
      return;
    }
    res.locals.auth = { ...mocks.currentAuth };
    next();
  },
  requireRole: (...allowedRoles: string[]) => (_req: any, res: any, next: any) => {
    const role = res.locals.auth?.role;
    if (!role) {
      res.status(401).json({ message: "Authentication token is required" });
      return;
    }
    if (!allowedRoles.includes(role)) {
      res.status(403).json({ message: "Insufficient permissions for this resource" });
      return;
    }
    next();
  },
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    unit: {
      findFirst: mocks.unitFindFirst,
    },
    resident: {
      findFirst: mocks.residentFindFirst,
    },
    technicianProfile: {
      findFirst: mocks.technicianProfileFindFirst,
    },
    ticket: {
      findFirst: mocks.findFirst,
      findMany: mocks.ticketFindMany,
      create: mocks.ticketCreate,
      updateMany: mocks.updateMany,
    },
    ticketEvent: {
      create: mocks.createEvent,
    },
    $transaction: async (callback: any) =>
      callback({
        unit: {
          findFirst: mocks.unitFindFirst,
        },
        resident: {
          findFirst: mocks.residentFindFirst,
        },
        technicianProfile: {
          findFirst: mocks.technicianProfileFindFirst,
        },
        ticket: {
          findFirst: mocks.findFirst,
          findMany: mocks.ticketFindMany,
          create: mocks.ticketCreate,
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

describe("Ticket status API (Existing Lifecycle Baseline Tests)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentAuth = {
      userId: "admin-1",
      organisationId: "org-1",
      role: "ADMIN",
    };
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

describe("Unauthenticated Requests (401 Verification without Data Exposure)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentAuth = null;
  });

  it("returns 401 for GET /api/v1/tickets when unauthenticated", async () => {
    const res = await request(app).get("/api/v1/tickets");
    expect(res.status).toBe(401);
    expect(res.body.message).toContain("Authentication token is required");
    expect(mocks.ticketFindMany).not.toHaveBeenCalled();
  });

  it("returns 401 for POST /api/v1/tickets when unauthenticated", async () => {
    const res = await request(app).post("/api/v1/tickets").send({});
    expect(res.status).toBe(401);
    expect(res.body.message).toContain("Authentication token is required");
    expect(mocks.ticketCreate).not.toHaveBeenCalled();
  });

  it("returns 401 for PATCH /api/v1/tickets/:id/assign when unauthenticated", async () => {
    const res = await request(app).patch("/api/v1/tickets/t-1/assign").send({ technicianId: "tech-1" });
    expect(res.status).toBe(401);
    expect(res.body.message).toContain("Authentication token is required");
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("returns 401 for PATCH /api/v1/tickets/:id/status when unauthenticated", async () => {
    const res = await request(app).patch("/api/v1/tickets/t-1/status").send({ status: "TRIAGED" });
    expect(res.status).toBe(401);
    expect(res.body.message).toContain("Authentication token is required");
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });
});

describe("Role-Based Access Control (RBAC) & Organisation Isolation Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("POST /api/v1/tickets (Ticket Creation)", () => {
    const validBody = {
      propertyId: "prop-1",
      unitId: "unit-1",
      title: "Leaking Faucet",
      description: "Kitchen sink is leaking water continuously",
    };

    it("allows a RESIDENT to create a ticket", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
      mocks.ticketCreate.mockResolvedValue({ id: "ticket-new-1", ...validBody });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .post("/api/v1/tickets")
        .send(validBody);

      expect(res.status).toBe(201);
      expect(res.body.message).toBe("Ticket created successfully");
      expect(mocks.ticketCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            organisationId: "org-1",
            createdById: "resident-1",
          }),
        })
      );
    });

    it("allows an ADMIN to create a ticket", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
      mocks.ticketCreate.mockResolvedValue({ id: "ticket-admin-1", ...validBody });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .post("/api/v1/tickets")
        .send(validBody);

      expect(res.status).toBe(201);
    });

    it("allows a MANAGER to create a ticket", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
      mocks.ticketCreate.mockResolvedValue({ id: "ticket-mgr-1", ...validBody });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .post("/api/v1/tickets")
        .send(validBody);

      expect(res.status).toBe(201);
    });

    it("denies a TECHNICIAN from creating a ticket (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };

      const res = await request(app)
        .post("/api/v1/tickets")
        .send(validBody);

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("Insufficient permissions");
      expect(mocks.ticketCreate).not.toHaveBeenCalled();
    });

    it("returns 404 if property/unit belongs to another organisation", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      // Property/unit exists in org-2, so org-1 query returns null
      mocks.unitFindFirst.mockResolvedValue(null);

      const res = await request(app)
        .post("/api/v1/tickets")
        .send(validBody);

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Property or unit not found");
      expect(mocks.ticketCreate).not.toHaveBeenCalled();
    });
  });

  describe("GET /api/v1/tickets (List Scoping & Intra-Tenant Isolation)", () => {
    it("scopes RESIDENT query to only their own created tickets (cannot read another resident's tickets)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.ticketFindMany.mockResolvedValue([
        { id: "t-1", createdById: "resident-1", organisationId: "org-1" },
      ]);

      const res = await request(app).get("/api/v1/tickets");

      expect(res.status).toBe(200);
      expect(mocks.ticketFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organisationId: "org-1",
            createdById: "resident-1",
          },
        })
      );
    });

    it("scopes TECHNICIAN query to only tickets assigned to them (cannot read other technicians' or unassigned tickets)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.ticketFindMany.mockResolvedValue([
        { id: "t-2", assignedToId: "tech-1", organisationId: "org-1" },
      ]);

      const res = await request(app).get("/api/v1/tickets");

      expect(res.status).toBe(200);
      expect(mocks.ticketFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organisationId: "org-1",
            assignedToId: "tech-1",
          },
        })
      );
    });

    it("returns all organisation tickets for ADMIN without creator/assignee restriction", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.ticketFindMany.mockResolvedValue([{ id: "t-1" }, { id: "t-2" }]);

      const res = await request(app).get("/api/v1/tickets");

      expect(res.status).toBe(200);
      expect(mocks.ticketFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organisationId: "org-1",
          },
        })
      );
    });

    it("returns all organisation tickets for MANAGER without creator/assignee restriction", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.ticketFindMany.mockResolvedValue([{ id: "t-1" }, { id: "t-2" }]);

      const res = await request(app).get("/api/v1/tickets");

      expect(res.status).toBe(200);
      expect(mocks.ticketFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            organisationId: "org-1",
          },
        })
      );
    });
  });

  describe("PATCH /api/v1/tickets/:id/assign (Technician Assignment)", () => {
    it("allows ADMIN to assign technician", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({ id: "t-1", status: TicketStatus.TRIAGED });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        userId: "tech-1",
        user: { id: "tech-1", name: "John Tech" },
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(200);
      expect(res.body.message).toBe("Technician assigned successfully");
    });

    it("allows MANAGER to assign technician", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValue({ id: "t-1", status: TicketStatus.TRIAGED });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        userId: "tech-1",
        user: { id: "tech-1", name: "John Tech" },
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(200);
    });

    it("denies RESIDENT from assigning technician (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("Insufficient permissions");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("denies TECHNICIAN from assigning technician (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-2" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("Insufficient permissions");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("returns 404 when attempting to assign a ticket belonging to another organisation", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      // Cross-tenant lookup returns null because organisationId does not match
      mocks.findFirst.mockResolvedValue(null);

      const res = await request(app)
        .patch("/api/v1/tickets/t-other-org/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Ticket not found");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("returns 409 when attempting to assign a ticket that is already ASSIGNED", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        status: TicketStatus.ASSIGNED,
        assignedToId: "tech-1",
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-2" });

      expect(res.status).toBe(409);
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });
  });

  describe("PATCH /api/v1/tickets/:id/status (Role-Based Transitions & Intra-Tenant Checks)", () => {
    it("denies RESIDENT from modifying ticket status (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "TRIAGED" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("Insufficient permissions");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("denies TECHNICIAN from updating a ticket assigned to a DIFFERENT technician in the same organisation (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.ASSIGNED,
        assignedToId: "tech-2",
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("only update status on tickets assigned to them");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("denies TECHNICIAN from updating an UNASSIGNED ticket (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.ASSIGNED,
        assignedToId: null,
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("only update status on tickets assigned to them");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("denies TECHNICIAN from triaging a NEW ticket (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.NEW,
        assignedToId: null,
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "TRIAGED" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("only update status on tickets assigned to them");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("allows assigned TECHNICIAN to start work (ASSIGNED -> IN_PROGRESS)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.ASSIGNED,
        assignedToId: "tech-1",
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("IN_PROGRESS");
    });

    it("allows assigned TECHNICIAN to mark work resolved (IN_PROGRESS -> RESOLVED)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.IN_PROGRESS,
        assignedToId: "tech-1",
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "RESOLVED" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("RESOLVED");
    });

    it("denies TECHNICIAN from closing a RESOLVED ticket (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.RESOLVED,
        assignedToId: "tech-1",
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "CLOSED" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("cannot perform this status transition");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("allows MANAGER to triage (NEW -> TRIAGED)", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.NEW,
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "TRIAGED" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("TRIAGED");
    });

    it("allows MANAGER to close ticket (RESOLVED -> CLOSED)", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.RESOLVED,
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "CLOSED" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("CLOSED");
    });

    it("denies MANAGER from performing administrative override on work-status (ASSIGNED -> IN_PROGRESS) (403 Forbidden)", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.ASSIGNED,
        assignedToId: "tech-1",
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(403);
      expect(res.body.message).toContain("Managers cannot perform administrative overrides");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("allows ADMIN to perform administrative override on work-status (ASSIGNED -> IN_PROGRESS)", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.ASSIGNED,
        assignedToId: "tech-1",
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("IN_PROGRESS");
    });
  });
});
