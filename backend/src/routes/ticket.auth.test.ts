import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { TicketStatus, UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findFirst: vi.fn(),
  findMany: vi.fn(),
  create: vi.fn(),
  updateMany: vi.fn(),
  unitFindFirst: vi.fn(),
  skillFindFirst: vi.fn(),
  technicianProfileFindFirst: vi.fn(),
  technicianPropertyCoverageFindFirst: vi.fn(),
  technicianSkillFindFirst: vi.fn(),
  createEvent: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    unit: { findFirst: mocks.unitFindFirst },
    resident: { findFirst: vi.fn() },
    skill: { findFirst: mocks.skillFindFirst },
    technicianProfile: { findFirst: mocks.technicianProfileFindFirst },
    technicianPropertyCoverage: {
      findFirst: mocks.technicianPropertyCoverageFindFirst,
    },
    technicianSkill: { findFirst: mocks.technicianSkillFindFirst },
    ticket: {
      findFirst: mocks.findFirst,
      findMany: mocks.findMany,
      create: mocks.create,
      updateMany: mocks.updateMany,
    },
    ticketEvent: { create: mocks.createEvent },
    $transaction: async (callback: any) =>
      callback({
        unit: { findFirst: mocks.unitFindFirst },
        resident: { findFirst: vi.fn() },
        skill: { findFirst: mocks.skillFindFirst },
        technicianProfile: { findFirst: mocks.technicianProfileFindFirst },
        technicianPropertyCoverage: {
          findFirst: mocks.technicianPropertyCoverageFindFirst,
        },
        technicianSkill: { findFirst: mocks.technicianSkillFindFirst },
        ticket: {
          findFirst: mocks.findFirst,
          findMany: mocks.findMany,
          create: mocks.create,
          updateMany: mocks.updateMany,
        },
        ticketEvent: { create: mocks.createEvent },
      }),
  },
}));

// Import real Express app with real authenticate + requireRole middleware
import app from "../app";

const TEST_SECRET = "ticket-auth-real-jwt-test-secret-32-chars";

function signToken(userId: string, organisationId: string, role: UserRole) {
  return jwt.sign({ organisationId, role }, TEST_SECRET, {
    subject: userId,
    algorithm: "HS256",
    expiresIn: "15m",
  });
}

describe("Ticket routes with REAL JWT authentication and role middleware", () => {
  const originalSecret = process.env.JWT_ACCESS_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = originalSecret;
    }
  });

  it("rejects unauthenticated GET /api/v1/tickets with 401", async () => {
    const res = await request(app).get("/api/v1/tickets");
    expect(res.status).toBe(401);
    expect(mocks.findMany).not.toHaveBeenCalled();
  });

  it("rejects tampered JWT on POST /api/v1/tickets with 401", async () => {
    const badToken = jwt.sign(
      { organisationId: "org-1", role: UserRole.ADMIN },
      "wrong-secret",
      { subject: "admin-1", algorithm: "HS256" }
    );

    const res = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${badToken}`)
      .send({
        propertyId: "p-1",
        unitId: "u-1",
        title: "Test",
        description: "Desc",
      });

    expect(res.status).toBe(401);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("denies RESIDENT calling PATCH /assign using real JWT + requireRole (403)", async () => {
    const token = signToken("res-1", "org-1", UserRole.RESIDENT);

    const res = await request(app)
      .patch("/api/v1/tickets/t-1/assign")
      .set("Authorization", `Bearer ${token}`)
      .send({ technicianId: "tech-1" });

    expect(res.status).toBe(403);
    expect(mocks.updateMany).not.toHaveBeenCalled();
  });

  it("denies TECHNICIAN calling POST /tickets using real JWT + requireRole (403)", async () => {
    const token = signToken("tech-1", "org-1", UserRole.TECHNICIAN);

    const res = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${token}`)
      .send({
        propertyId: "p-1",
        unitId: "u-1",
        title: "Test",
        description: "Desc",
      });

    expect(res.status).toBe(403);
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("allows MANAGER to assign technician using real JWT (200)", async () => {
    const token = signToken("mgr-1", "org-1", UserRole.MANAGER);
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
    mocks.technicianPropertyCoverageFindFirst.mockResolvedValue({ id: "cov-1" });
    mocks.updateMany.mockResolvedValue({ count: 1 });
    mocks.createEvent.mockResolvedValue({});

    const res = await request(app)
      .patch("/api/v1/tickets/t-1/assign")
      .set("Authorization", `Bearer ${token}`)
      .send({ technicianId: "tech-1" });

    expect(res.status).toBe(200);
    expect(mocks.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "t-1",
          organisationId: "org-1",
        }),
      })
    );
  });

  it("scopes GET /api/v1/tickets using organisationId and userId extracted from real JWT", async () => {
    const token = signToken("res-99", "org-real", UserRole.RESIDENT);
    mocks.findMany.mockResolvedValue([]);

    const res = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organisationId: "org-real",
          createdById: "res-99",
        },
      })
    );
  });
});
