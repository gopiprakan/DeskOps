import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { TicketStatus, UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  propertyFindMany: vi.fn(),
  propertyFindFirst: vi.fn(),
  unitFindMany: vi.fn(),
  skillFindFirst: vi.fn(),
  ticketFindFirst: vi.fn(),
  ticketGroupBy: vi.fn(),
  ticketCount: vi.fn(),
  technicianProfileFindMany: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    property: {
      findMany: mocks.propertyFindMany,
      findFirst: mocks.propertyFindFirst,
    },
    unit: {
      findMany: mocks.unitFindMany,
    },
    skill: {
      findFirst: mocks.skillFindFirst,
    },
    ticket: {
      findFirst: mocks.ticketFindFirst,
      groupBy: mocks.ticketGroupBy,
      count: mocks.ticketCount,
    },
    technicianProfile: {
      findMany: mocks.technicianProfileFindMany,
    },
  },
}));

import app from "../app";

const SECRET = "lookup-routes-unit-secret";

function bearer(role: UserRole, userId = "user-1", organisationId = "org-1") {
  return `Bearer ${jwt.sign({ organisationId, role }, SECRET, {
    subject: userId,
    algorithm: "HS256",
  })}`;
}

describe("Tenant-scoped lookup APIs and ticket metrics", () => {
  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    vi.clearAllMocks();

    mocks.propertyFindMany.mockResolvedValue([
      { id: "prop-1", name: "Harbor Tower", address: "100 Main St" },
    ]);
    mocks.propertyFindFirst.mockResolvedValue({ id: "prop-1" });
    mocks.unitFindMany.mockResolvedValue([
      {
        id: "unit-1",
        propertyId: "prop-1",
        unitNumber: "101",
        property: { id: "prop-1", name: "Harbor Tower" },
      },
    ]);
    mocks.skillFindFirst.mockResolvedValue({ id: "skill-1" });
    mocks.ticketFindFirst.mockResolvedValue({
      id: "ticket-1",
      propertyId: "prop-1",
      requiredSkillId: "skill-1",
    });
    mocks.technicianProfileFindMany.mockResolvedValue([
      {
        id: "prof-1",
        userId: "tech-1",
        availability: true,
        user: {
          id: "tech-1",
          name: "Alex Tech",
          email: "alex@org.test",
          role: UserRole.TECHNICIAN,
        },
        skills: [
          {
            skillId: "skill-1",
            skill: { id: "skill-1", name: "HVAC" },
          },
        ],
        propertyCoverages: [
          {
            propertyId: "prop-1",
            property: {
              id: "prop-1",
              name: "Harbor Tower",
              address: "100 Main St",
            },
          },
        ],
      },
    ]);
    mocks.ticketGroupBy.mockResolvedValue([
      { status: TicketStatus.NEW, _count: { _all: 60 } },
      { status: TicketStatus.IN_PROGRESS, _count: { _all: 45 } },
      { status: TicketStatus.RESOLVED, _count: { _all: 15 } },
      { status: TicketStatus.CLOSED, _count: { _all: 5 } },
    ]);
    mocks.ticketCount
      .mockResolvedValueOnce(12)
      .mockResolvedValueOnce(4);
  });

  it("requires authentication on /properties, /units, /technicians, and /tickets/metrics", async () => {
    const responses = await Promise.all([
      request(app).get("/api/v1/properties"),
      request(app).get("/api/v1/units"),
      request(app).get("/api/v1/technicians"),
      request(app).get("/api/v1/tickets/metrics"),
    ]);

    for (const res of responses) {
      expect(res.status).toBe(401);
    }
  });

  it("allows all org roles to search properties and property-filtered units", async () => {
    const resProps = await request(app)
      .get("/api/v1/properties?search=Harbor")
      .set("Authorization", bearer(UserRole.RESIDENT, "res-1", "org-1"));

    expect(resProps.status).toBe(200);
    expect(resProps.body.properties).toHaveLength(1);
    expect(mocks.propertyFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organisationId: "org-1",
        }),
      })
    );

    const resUnits = await request(app)
      .get("/api/v1/units?propertyId=prop-1&search=101")
      .set("Authorization", bearer(UserRole.RESIDENT, "res-1", "org-1"));

    expect(resUnits.status).toBe(200);
    expect(resUnits.body.units).toHaveLength(1);
    expect(mocks.propertyFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "prop-1", organisationId: "org-1" },
      })
    );
  });

  it("returns 404 on /units when propertyId belongs to another organisation", async () => {
    mocks.propertyFindFirst.mockResolvedValueOnce(null);

    const res = await request(app)
      .get("/api/v1/units?propertyId=foreign-prop")
      .set("Authorization", bearer(UserRole.MANAGER, "mgr-1", "org-1"));

    expect(res.status).toBe(404);
    expect(mocks.unitFindMany).not.toHaveBeenCalled();
  });

  it("restricts GET /technicians strictly to ADMIN and MANAGER", async () => {
    const resResident = await request(app)
      .get("/api/v1/technicians")
      .set("Authorization", bearer(UserRole.RESIDENT, "res-1", "org-1"));
    expect(resResident.status).toBe(403);

    const resTech = await request(app)
      .get("/api/v1/technicians")
      .set("Authorization", bearer(UserRole.TECHNICIAN, "tech-1", "org-1"));
    expect(resTech.status).toBe(403);

    const resManager = await request(app)
      .get("/api/v1/technicians?eligibleForTicketId=ticket-1")
      .set("Authorization", bearer(UserRole.MANAGER, "mgr-1", "org-1"));

    expect(resManager.status).toBe(200);
    expect(resManager.body.technicians).toHaveLength(1);
    expect(resManager.body.technicians[0].eligible).toBe(true);
    expect(resManager.body.technicians[0].user.passwordHash).toBeUndefined();
  });

  it("returns 404 on /technicians when eligibleForTicketId belongs to another tenant", async () => {
    mocks.ticketFindFirst.mockResolvedValueOnce(null);

    const res = await request(app)
      .get("/api/v1/technicians?eligibleForTicketId=foreign-ticket")
      .set("Authorization", bearer(UserRole.ADMIN, "admin-1", "org-1"));

    expect(res.status).toBe(404);
  });

  it("aggregates ticket metrics via Prisma groupBy/count beyond 100 tickets with role scoping", async () => {
    const resAdmin = await request(app)
      .get("/api/v1/tickets/metrics")
      .set("Authorization", bearer(UserRole.ADMIN, "admin-1", "org-1"));

    expect(resAdmin.status).toBe(200);
    expect(resAdmin.body.metrics).toEqual({
      total: 125,
      open: 105,
      resolved: 15,
      closed: 5,
      highUrgentOpen: 12,
      tempControlledOpen: 4,
      byStatus: {
        NEW: 60,
        TRIAGED: 0,
        ASSIGNED: 0,
        IN_PROGRESS: 45,
        ON_HOLD: 0,
        RESOLVED: 15,
        CLOSED: 5,
      },
    });

    mocks.ticketCount.mockReset();
    mocks.ticketCount.mockResolvedValueOnce(2).mockResolvedValueOnce(1);

    await request(app)
      .get("/api/v1/tickets/metrics")
      .set("Authorization", bearer(UserRole.RESIDENT, "res-7", "org-1"));

    expect(mocks.ticketGroupBy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { organisationId: "org-1", createdById: "res-7" },
      })
    );

    mocks.ticketCount.mockReset();
    mocks.ticketCount.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await request(app)
      .get("/api/v1/tickets/metrics")
      .set("Authorization", bearer(UserRole.TECHNICIAN, "tech-1", "org-1"));

    expect(mocks.ticketGroupBy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { organisationId: "org-1", assignedToId: "tech-1" },
      })
    );
  });
});
