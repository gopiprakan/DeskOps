import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { TicketPriority, TicketStatus, UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  commentFindFirst: vi.fn(),
  updateMany: vi.fn(),
  createEvent: vi.fn(),

  ticketEventFindMany: vi.fn(),
  ticketFindMany: vi.fn(),
  ticketCreate: vi.fn(),
  unitFindFirst: vi.fn(),
  residentFindFirst: vi.fn(),
  skillFindFirst: vi.fn(),
  technicianProfileFindFirst: vi.fn(),
  technicianPropertyCoverageFindFirst: vi.fn(),
  technicianSkillFindFirst: vi.fn(),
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
    skill: {
      findFirst: mocks.skillFindFirst,
    },
    technicianProfile: {
      findFirst: mocks.technicianProfileFindFirst,
    },
    technicianPropertyCoverage: {
      findFirst: mocks.technicianPropertyCoverageFindFirst,
    },
    technicianSkill: {
      findFirst: mocks.technicianSkillFindFirst,
    },
    ticket: {
      findFirst: mocks.findFirst,
      findMany: mocks.ticketFindMany,
      create: mocks.ticketCreate,
      updateMany: mocks.updateMany,
    },
    ticketComment: {
      findFirst: mocks.commentFindFirst,
    },
    ticketEvent: {
      create: mocks.createEvent,
      findMany: mocks.ticketEventFindMany,
    },
    $transaction: async (callback: any) =>
      callback({
        unit: {
          findFirst: mocks.unitFindFirst,
        },
        resident: {
          findFirst: mocks.residentFindFirst,
        },
        skill: {
          findFirst: mocks.skillFindFirst,
        },
        technicianProfile: {
          findFirst: mocks.technicianProfileFindFirst,
        },
        technicianPropertyCoverage: {
          findFirst: mocks.technicianPropertyCoverageFindFirst,
        },
        technicianSkill: {
          findFirst: mocks.technicianSkillFindFirst,
        },
        ticket: {
          findFirst: mocks.findFirst,
          findMany: mocks.ticketFindMany,
          create: mocks.ticketCreate,
          updateMany: mocks.updateMany,
        },
        ticketComment: {
          findFirst: mocks.commentFindFirst,
        },
        ticketEvent: {
          create: mocks.createEvent,
          findMany: mocks.ticketEventFindMany,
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
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        propertyId: "prop-1",
        requiredSkillId: null,
        status: TicketStatus.TRIAGED,
      });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        id: "prof-1",
        userId: "tech-1",
        user: { id: "tech-1", name: "John Tech" },
      });
      mocks.technicianPropertyCoverageFindFirst.mockResolvedValue({ id: "cov-1" });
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
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        propertyId: "prop-1",
        requiredSkillId: null,
        status: TicketStatus.TRIAGED,
      });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        id: "prof-1",
        userId: "tech-1",
        user: { id: "tech-1", name: "John Tech" },
      });
      mocks.technicianPropertyCoverageFindFirst.mockResolvedValue({ id: "cov-1" });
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


    it("prevents closing a temperature-controlled ticket without a follow-up check", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };

      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.RESOLVED,
        isTemperatureControlled: true,
      });

      mocks.commentFindFirst.mockResolvedValue(null);

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "CLOSED" });

      expect(res.status).toBe(400);
      expect(res.body.message).toContain("follow-up temperature check");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("allows closing a temperature-controlled ticket when a follow-up check with a reading exists", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };

      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.RESOLVED,
        isTemperatureControlled: true,
      });

      mocks.commentFindFirst.mockResolvedValue({
        id: "comment-1",
      });

      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "CLOSED" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("CLOSED");

      expect(mocks.commentFindFirst).toHaveBeenCalledWith({
        where: {
          organisationId: "org-1",
          ticketId: "t-1",
          isFollowUpCheck: true,
          temperatureReading: { not: null },
        },
        select: { id: true },
      });
    });

    it("allows closing an ordinary ticket without a temperature follow-up check", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };

      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.RESOLVED,
        isTemperatureControlled: false,
      });

      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "CLOSED" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("CLOSED");
      expect(mocks.commentFindFirst).not.toHaveBeenCalled();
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

describe("Core Ticket Lifecycle, Detail, History & Validation Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("Lifecycle Timestamps & Additional Transitions", () => {
    it("populates resolvedAt when transitioning IN_PROGRESS -> RESOLVED", async () => {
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
      expect(mocks.updateMany).toHaveBeenCalledWith({
        where: {
          id: "t-1",
          organisationId: "org-1",
          status: TicketStatus.IN_PROGRESS,
        },
        data: {
          status: TicketStatus.RESOLVED,
          resolvedAt: expect.any(Date),
        },
      });
    });

    it("populates closedAt when transitioning RESOLVED -> CLOSED", async () => {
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
      expect(mocks.updateMany).toHaveBeenCalledWith({
        where: {
          id: "t-1",
          organisationId: "org-1",
          status: TicketStatus.RESOLVED,
        },
        data: {
          status: TicketStatus.CLOSED,
          closedAt: expect.any(Date),
        },
      });
    });

    it("allows assigned TECHNICIAN to move IN_PROGRESS -> ON_HOLD -> IN_PROGRESS", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.IN_PROGRESS,
        assignedToId: "tech-1",
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const holdRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "ON_HOLD", note: "Waiting for spare part" });
      expect(holdRes.status).toBe(200);

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.ON_HOLD,
        assignedToId: "tech-1",
      });

      const resumeRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS", note: "Part arrived" });
      expect(resumeRes.status).toBe(200);
    });

    it("rejects transitions out of CLOSED (400 Bad Request)", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        status: TicketStatus.CLOSED,
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(400);
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("rejects non-string status note (400 Bad Request)", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "TRIAGED", note: 123 });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid status note");
    });
  });

  describe("Temperature-Input & Ticket Field Validation", () => {
    const baseBody = {
      propertyId: "prop-1",
      unitId: "unit-1",
      title: "Cold storage alarm",
      description: "Chiller temperature rising",
    };

    beforeEach(() => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
    });

    it("rejects invalid ticket priority (400)", async () => {
      const res = await request(app)
        .post("/api/v1/tickets")
        .send({ ...baseBody, priority: "CRITICAL" });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid ticket priority");
    });

    it("rejects isTemperatureControlled=true without temperatureZone (400)", async () => {
      const res = await request(app)
        .post("/api/v1/tickets")
        .send({
          ...baseBody,
          isTemperatureControlled: true,
          temperatureZone: "   ",
          temperatureReading: 4.5,
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Temperature zone is required");
    });

    it("rejects isTemperatureControlled=true with missing or out-of-range temperatureReading (400)", async () => {
      const missingRes = await request(app)
        .post("/api/v1/tickets")
        .send({
          ...baseBody,
          isTemperatureControlled: true,
          temperatureZone: "Zone A",
        });
      expect(missingRes.status).toBe(400);
      expect(missingRes.body.message).toBe("A valid temperature reading is required");

      const outOfRangeRes = await request(app)
        .post("/api/v1/tickets")
        .send({
          ...baseBody,
          isTemperatureControlled: true,
          temperatureZone: "Zone A",
          temperatureReading: 10000,
        });
      expect(outOfRangeRes.status).toBe(400);
      expect(outOfRangeRes.body.message).toBe("A valid temperature reading is required");
    });

    it("accepts valid temperature-controlled ticket payload (201)", async () => {
      mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
      mocks.ticketCreate.mockResolvedValue({
        id: "t-temp-1",
        ...baseBody,
        isTemperatureControlled: true,
        temperatureZone: "Zone A",
        temperatureReading: -18.5,
      });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .post("/api/v1/tickets")
        .send({
          ...baseBody,
          priority: TicketPriority.HIGH,
          isTemperatureControlled: true,
          temperatureZone: " Zone A ",
          temperatureReading: -18.5,
        });

      expect(res.status).toBe(201);
      expect(mocks.ticketCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isTemperatureControlled: true,
            temperatureZone: "Zone A",
            temperatureReading: -18.5,
          }),
        })
      );
    });

    it("rejects invalid status filter on GET /api/v1/tickets (400)", async () => {
      const res = await request(app).get("/api/v1/tickets?status=UNKNOWN");
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid ticket status");
    });

    it("returns 404 on PATCH /assign when technician is unavailable or not found", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({ id: "t-1", status: TicketStatus.TRIAGED });
      mocks.technicianProfileFindFirst.mockResolvedValue(null);

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-unavailable" });

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Available technician not found");
    });
  });

  describe("GET /api/v1/tickets/:id (Ticket Detail)", () => {
    it("returns 401 when unauthenticated", async () => {
      mocks.currentAuth = null;
      const res = await request(app).get("/api/v1/tickets/t-1");
      expect(res.status).toBe(401);
      expect(mocks.findFirst).not.toHaveBeenCalled();
    });

    it("returns 404 when ticket is missing or belongs to another organisation", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue(null);

      const res = await request(app).get("/api/v1/tickets/t-other-org");

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Ticket not found");
      expect(mocks.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "t-other-org", organisationId: "org-1" },
        })
      );
    });

    it("allows ADMIN and MANAGER to view any organisation ticket (200)", async () => {
      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-2",
        assignedToId: "tech-1",
      });

      const res = await request(app).get("/api/v1/tickets/t-1");
      expect(res.status).toBe(200);
      expect(res.body.ticket.id).toBe("t-1");
    });

    it("allows RESIDENT to view own ticket (200) and denies another resident's ticket (403)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-own",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: null,
      });
      const ownRes = await request(app).get("/api/v1/tickets/t-own");
      expect(ownRes.status).toBe(200);

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-other-res",
        organisationId: "org-1",
        createdById: "resident-2",
        assignedToId: null,
      });
      const otherRes = await request(app).get("/api/v1/tickets/t-other-res");
      expect(otherRes.status).toBe(403);
    });

    it("allows TECHNICIAN to view assigned ticket (200) and denies unassigned/other technician ticket (403)", async () => {
      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-assigned",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
      });
      const assignedRes = await request(app).get("/api/v1/tickets/t-assigned");
      expect(assignedRes.status).toBe(200);

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-unassigned",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: null,
      });
      const unassignedRes = await request(app).get("/api/v1/tickets/t-unassigned");
      expect(unassignedRes.status).toBe(403);
    });
  });

  describe("GET /api/v1/tickets/:id/history (Chronological Event History)", () => {
    it("returns 401 when unauthenticated", async () => {
      mocks.currentAuth = null;
      const res = await request(app).get("/api/v1/tickets/t-1/history");
      expect(res.status).toBe(401);
      expect(mocks.ticketEventFindMany).not.toHaveBeenCalled();
    });

    it("returns 404 when ticket belongs to another organisation", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue(null);

      const res = await request(app).get("/api/v1/tickets/t-other-org/history");
      expect(res.status).toBe(404);
      expect(mocks.ticketEventFindMany).not.toHaveBeenCalled();
    });

    it("denies RESIDENT viewing another resident's ticket history (403) and TECHNICIAN viewing unassigned history (403)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-2",
        createdById: "resident-2",
        assignedToId: null,
      });
      const resForbidden = await request(app).get("/api/v1/tickets/t-2/history");
      expect(resForbidden.status).toBe(403);
      expect(mocks.ticketEventFindMany).not.toHaveBeenCalled();

      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-3",
        createdById: "resident-1",
        assignedToId: "tech-2",
      });
      const techForbidden = await request(app).get("/api/v1/tickets/t-3/history");
      expect(techForbidden.status).toBe(403);
      expect(mocks.ticketEventFindMany).not.toHaveBeenCalled();
    });

    it("returns chronological history (asc) scoped by organisationId for authorized roles (200)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
      });
      mocks.ticketEventFindMany.mockResolvedValue([
        { id: "ev-1", fromStatus: null, toStatus: TicketStatus.NEW },
        { id: "ev-2", fromStatus: TicketStatus.NEW, toStatus: TicketStatus.TRIAGED },
      ]);

      const res = await request(app).get("/api/v1/tickets/t-1/history");

      expect(res.status).toBe(200);
      expect(res.body.count).toBe(2);
      expect(res.body.events).toHaveLength(2);
      expect(mocks.ticketEventFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { ticketId: "t-1", organisationId: "org-1" },
          orderBy: { createdAt: "asc" },
        })
      );
    });
  });

  describe("Configurable Reopen Window (RESOLVED -> IN_PROGRESS)", () => {
    const originalWindowEnv = process.env.TICKET_REOPEN_WINDOW_HOURS;
    const fixedNow = new Date("2026-12-03T12:00:00.000Z");

    beforeEach(() => {
      delete process.env.TICKET_REOPEN_WINDOW_HOURS;
      vi.useFakeTimers();
      vi.setSystemTime(fixedNow);
    });

    afterEach(() => {
      vi.useRealTimers();
      if (originalWindowEnv === undefined) {
        delete process.env.TICKET_REOPEN_WINDOW_HOURS;
      } else {
        process.env.TICKET_REOPEN_WINDOW_HOURS = originalWindowEnv;
      }
    });

    it("allows ADMIN to reopen RESOLVED ticket within 72h, clearing resolvedAt and recording TicketEvent", async () => {
      const resolvedAt = new Date(fixedNow.getTime() - 2 * 60 * 60 * 1000);
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt,
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS", note: "Issue recurred" });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe("IN_PROGRESS");
      expect(mocks.updateMany).toHaveBeenCalledWith({
        where: {
          id: "t-1",
          organisationId: "org-1",
          status: TicketStatus.RESOLVED,
          resolvedAt,
        },
        data: {
          status: TicketStatus.IN_PROGRESS,
          resolvedAt: null,
        },
      });
      expect(mocks.createEvent).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organisationId: "org-1",
          ticketId: "t-1",
          actorId: "admin-1",
          fromStatus: TicketStatus.RESOLVED,
          toStatus: TicketStatus.IN_PROGRESS,
          note: "Issue recurred",
        }),
      });
    });

    it("allows MANAGER and creator RESIDENT to reopen within window, and denies other RESIDENT", async () => {
      const resolvedAt = new Date(fixedNow.getTime() - 10 * 60 * 60 * 1000);
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      mocks.currentAuth = {
        userId: "mgr-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt,
      });
      const mgrRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(mgrRes.status).toBe(200);

      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt,
      });
      const ownRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(ownRes.status).toBe(200);

      mocks.currentAuth = {
        userId: "resident-2",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt,
      });
      const otherRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(otherRes.status).toBe(403);
    });

    it("denies RESIDENT from moving ASSIGNED -> IN_PROGRESS (403) and TECHNICIAN from reopening RESOLVED -> IN_PROGRESS (403)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.ASSIGNED,
      });
      const resAssigned = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(resAssigned.status).toBe(403);

      mocks.currentAuth = {
        userId: "tech-1",
        organisationId: "org-1",
        role: "TECHNICIAN",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt: new Date(fixedNow.getTime() - 1000),
      });
      const techReopen = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(techReopen.status).toBe(403);
      expect(techReopen.body.message).toBe(
        "Technicians cannot reopen resolved tickets"
      );
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("allows exact boundary (72h) and rejects expired window (72h + 1ms)", async () => {
      const exactBoundary = new Date(fixedNow.getTime() - 72 * 60 * 60 * 1000);
      const expiredByOneMs = new Date(
        fixedNow.getTime() - (72 * 60 * 60 * 1000 + 1)
      );

      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt: exactBoundary,
      });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const exactRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(exactRes.status).toBe(200);

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        assignedToId: "tech-1",
        status: TicketStatus.RESOLVED,
        resolvedAt: expiredByOneMs,
      });
      const expiredRes = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });
      expect(expiredRes.status).toBe(400);
      expect(expiredRes.body.message).toBe("Ticket reopen window has expired");
    });

    it("rejects reopen when resolvedAt is null (400) or ticket is CLOSED (400)", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-null",
        organisationId: "org-1",
        createdById: "resident-1",
        status: TicketStatus.RESOLVED,
        resolvedAt: null,
      });
      const nullRes = await request(app)
        .patch("/api/v1/tickets/t-null/status")
        .send({ status: "IN_PROGRESS" });
      expect(nullRes.status).toBe(400);
      expect(nullRes.body.message).toBe(
        "Ticket cannot be reopened without a resolved timestamp"
      );

      mocks.findFirst.mockResolvedValueOnce({
        id: "t-closed",
        organisationId: "org-1",
        createdById: "resident-1",
        status: TicketStatus.CLOSED,
        resolvedAt: new Date(fixedNow.getTime() - 1000),
      });
      const closedRes = await request(app)
        .patch("/api/v1/tickets/t-closed/status")
        .send({ status: "IN_PROGRESS" });
      expect(closedRes.status).toBe(400);
      expect(closedRes.body.message).toBe("Invalid ticket status transition");
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("rejects reopening with 500 when TICKET_REOPEN_WINDOW_HOURS is invalid", async () => {
      process.env.TICKET_REOPEN_WINDOW_HOURS = "0";
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        organisationId: "org-1",
        createdById: "resident-1",
        status: TicketStatus.RESOLVED,
        resolvedAt: new Date(fixedNow.getTime() - 1000),
      });

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(500);
      expect(res.body.message).toBe("Ticket reopen configuration is invalid");
      expect(mocks.updateMany).not.toHaveBeenCalled();
      expect(mocks.createEvent).not.toHaveBeenCalled();
    });

    it("returns 404 on cross-organisation reopen attempt", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.findFirst.mockResolvedValue(null);

      const res = await request(app)
        .patch("/api/v1/tickets/t-org-b/status")
        .send({ status: "IN_PROGRESS" });

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Ticket not found");
    });
  });

  describe("Technician Skills & Property Coverage Validation", () => {
    it("rejects non-string or blank requiredSkillId on POST /api/v1/tickets (400)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };

      const res = await request(app)
        .post("/api/v1/tickets")
        .send({
          propertyId: "prop-1",
          unitId: "unit-1",
          requiredSkillId: "   ",
          title: "AC Repair",
          description: "Cooling unit stopped",
        });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid required skill ID");
    });

    it("returns 404 on POST /api/v1/tickets when requiredSkillId does not belong to organisation", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
      mocks.skillFindFirst.mockResolvedValue(null);

      const res = await request(app)
        .post("/api/v1/tickets")
        .send({
          propertyId: "prop-1",
          unitId: "unit-1",
          requiredSkillId: "skill-other-org",
          title: "AC Repair",
          description: "Cooling unit stopped",
        });

      expect(res.status).toBe(404);
      expect(res.body.message).toBe("Skill not found");
      expect(mocks.ticketCreate).not.toHaveBeenCalled();
    });

    it("creates ticket with valid requiredSkillId in organisation (201)", async () => {
      mocks.currentAuth = {
        userId: "resident-1",
        organisationId: "org-1",
        role: "RESIDENT",
      };
      mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
      mocks.skillFindFirst.mockResolvedValue({ id: "skill-hvac", organisationId: "org-1" });
      mocks.ticketCreate.mockResolvedValue({
        id: "t-skill-1",
        requiredSkillId: "skill-hvac",
      });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .post("/api/v1/tickets")
        .send({
          propertyId: "prop-1",
          unitId: "unit-1",
          requiredSkillId: " skill-hvac ",
          title: "AC Repair",
          description: "Cooling unit stopped",
        });

      expect(res.status).toBe(201);
      expect(mocks.ticketCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            requiredSkillId: "skill-hvac",
          }),
        })
      );
    });

    it("rejects assignment when technician does not cover the ticket's property (400)", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        propertyId: "prop-1",
        requiredSkillId: null,
        status: TicketStatus.TRIAGED,
      });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        id: "prof-1",
        userId: "tech-1",
        user: { id: "tech-1", name: "Tech One" },
      });
      mocks.technicianPropertyCoverageFindFirst.mockResolvedValue(null);

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "Technician does not cover the ticket's property"
      );
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("rejects assignment when technician lacks the ticket's required skill (400)", async () => {
      mocks.currentAuth = {
        userId: "manager-1",
        organisationId: "org-1",
        role: "MANAGER",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        propertyId: "prop-1",
        requiredSkillId: "skill-hvac",
        status: TicketStatus.TRIAGED,
      });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        id: "prof-1",
        userId: "tech-1",
        user: { id: "tech-1", name: "Tech One" },
      });
      mocks.technicianPropertyCoverageFindFirst.mockResolvedValue({ id: "cov-1" });
      mocks.technicianSkillFindFirst.mockResolvedValue(null);

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(400);
      expect(res.body.message).toBe(
        "Technician lacks the required skill for this ticket"
      );
      expect(mocks.updateMany).not.toHaveBeenCalled();
    });

    it("assigns technician when property coverage and required skill both match (200)", async () => {
      mocks.currentAuth = {
        userId: "admin-1",
        organisationId: "org-1",
        role: "ADMIN",
      };
      mocks.findFirst.mockResolvedValue({
        id: "t-1",
        propertyId: "prop-1",
        requiredSkillId: "skill-hvac",
        status: TicketStatus.TRIAGED,
      });
      mocks.technicianProfileFindFirst.mockResolvedValue({
        id: "prof-1",
        userId: "tech-1",
        user: { id: "tech-1", name: "Tech One" },
      });
      mocks.technicianPropertyCoverageFindFirst.mockResolvedValue({ id: "cov-1" });
      mocks.technicianSkillFindFirst.mockResolvedValue({ id: "ts-1" });
      mocks.updateMany.mockResolvedValue({ count: 1 });
      mocks.createEvent.mockResolvedValue({});

      const res = await request(app)
        .patch("/api/v1/tickets/t-1/assign")
        .send({ technicianId: "tech-1" });

      expect(res.status).toBe(200);
      expect(res.body.technician.id).toBe("tech-1");
    });
  });
});
