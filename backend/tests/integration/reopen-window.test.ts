import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { TicketPriority, TicketStatus } from "@prisma/client";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

async function seedResolvedTicket(params: {
  organisationId: string;
  propertyId: string;
  unitId: string;
  createdById: string;
  assignedToId: string;
  resolvedAt: Date | null;
  status?: TicketStatus;
}) {
  return prisma.$transaction(async (tx) => {
    const status = params.status ?? TicketStatus.RESOLVED;
    const ticket = await tx.ticket.create({
      data: {
        organisationId: params.organisationId,
        propertyId: params.propertyId,
        unitId: params.unitId,
        createdById: params.createdById,
        assignedToId: params.assignedToId,
        status,
        priority: TicketPriority.MEDIUM,
        title: "Reopen Window Integration Ticket",
        description: "Integration test for reopen window",
        resolvedAt: params.resolvedAt,
        closedAt: status === TicketStatus.CLOSED ? new Date() : null,
      },
    });

    await tx.ticketEvent.create({
      data: {
        organisationId: params.organisationId,
        ticketId: ticket.id,
        actorId: params.assignedToId,
        fromStatus: TicketStatus.IN_PROGRESS,
        toStatus: status,
        note: "Initial seeded resolution",
      },
    });

    return ticket;
  });
}

describe("PostgreSQL Ticket Reopen Window Integration", () => {
  const originalWindowEnv = process.env.TICKET_REOPEN_WINDOW_HOURS;

  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let adminAToken: string;
  let managerAToken: string;
  let tech1AToken: string;
  let resident1AToken: string;
  let resident2AToken: string;
  let adminBToken: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    delete process.env.TICKET_REOPEN_WINDOW_HOURS;
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("ReopenOrgA");
    orgB = await seedOrganisationFixture("ReopenOrgB");

    [
      adminAToken,
      managerAToken,
      tech1AToken,
      resident1AToken,
      resident2AToken,
      adminBToken,
    ] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.admin),
      loginAndGetToken(app, orgA.organisationId, orgA.manager),
      loginAndGetToken(app, orgA.organisationId, orgA.technician1),
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
      loginAndGetToken(app, orgA.organisationId, orgA.resident2),
      loginAndGetToken(app, orgB.organisationId, orgB.admin),
    ]);
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalWindowEnv === undefined) {
      delete process.env.TICKET_REOPEN_WINDOW_HOURS;
    } else {
      process.env.TICKET_REOPEN_WINDOW_HOURS = originalWindowEnv;
    }
  });

  afterAll(async () => {
    await cleanTestDatabase();
    await prisma.$disconnect();
  });

  it("permits ADMIN, MANAGER, and creator RESIDENT to reopen, clears resolvedAt, preserves assignedToId, and records TicketEvent", async () => {
    const recentResolvedAt = new Date(Date.now() - 2 * 60 * 60 * 1000);

    const t1 = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: recentResolvedAt,
    });
    const t2 = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: recentResolvedAt,
    });
    const t3 = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: recentResolvedAt,
    });

    const resAdmin = await request(app)
      .patch(`/api/v1/tickets/${t1.id}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS, note: "Admin reopen" });
    expect(resAdmin.status).toBe(200);

    const resManager = await request(app)
      .patch(`/api/v1/tickets/${t2.id}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS, note: "Manager reopen" });
    expect(resManager.status).toBe(200);

    const resResident = await request(app)
      .patch(`/api/v1/tickets/${t3.id}/status`)
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS, note: "Resident reopen" });
    expect(resResident.status).toBe(200);

    const updated3 = await prisma.ticket.findUniqueOrThrow({ where: { id: t3.id } });
    expect(updated3.status).toBe(TicketStatus.IN_PROGRESS);
    expect(updated3.resolvedAt).toBeNull();
    expect(updated3.assignedToId).toBe(orgA.technician1.id);

    const events3 = await prisma.ticketEvent.findMany({
      where: { ticketId: t3.id },
      orderBy: { createdAt: "asc" },
    });
    expect(events3).toHaveLength(2);
    expect(events3[1]).toEqual(
      expect.objectContaining({
        actorId: orgA.resident1.id,
        fromStatus: TicketStatus.RESOLVED,
        toStatus: TicketStatus.IN_PROGRESS,
        note: "Resident reopen",
      })
    );
  });

  it("denies TECHNICIAN, other RESIDENT, and cross-organisation reopen attempts without modifying PostgreSQL", async () => {
    const recentResolvedAt = new Date(Date.now() - 60 * 60 * 1000);
    const ticketA = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: recentResolvedAt,
    });

    const techReopen = await request(app)
      .patch(`/api/v1/tickets/${ticketA.id}/status`)
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(techReopen.status).toBe(403);

    const otherResReopen = await request(app)
      .patch(`/api/v1/tickets/${ticketA.id}/status`)
      .set("Authorization", `Bearer ${resident2AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(otherResReopen.status).toBe(403);

    const crossOrgReopen = await request(app)
      .patch(`/api/v1/tickets/${ticketA.id}/status`)
      .set("Authorization", `Bearer ${adminBToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(crossOrgReopen.status).toBe(404);

    const ticketAfter = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketA.id },
    });
    expect(ticketAfter.status).toBe(TicketStatus.RESOLVED);
    expect(ticketAfter.resolvedAt).not.toBeNull();

    const eventsAfter = await prisma.ticketEvent.findMany({
      where: { ticketId: ticketA.id },
    });
    expect(eventsAfter).toHaveLength(1);
  });

  it("enforces exact boundary, expired window, custom config, invalid config, missing resolvedAt, and CLOSED immutability", async () => {
    const fixedNow = new Date("2026-12-03T12:00:00.000Z");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(fixedNow);

    // Exact 72h boundary -> allowed
    const boundaryTicket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: new Date(fixedNow.getTime() - 72 * 60 * 60 * 1000),
    });
    const boundaryRes = await request(app)
      .patch(`/api/v1/tickets/${boundaryTicket.id}/status`)
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(boundaryRes.status).toBe(200);

    // Expired by 1ms -> rejected (400)
    const expiredTicket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: new Date(fixedNow.getTime() - (72 * 60 * 60 * 1000 + 1)),
    });
    const expiredRes = await request(app)
      .patch(`/api/v1/tickets/${expiredTicket.id}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(expiredRes.status).toBe(400);
    expect(expiredRes.body.message).toBe("Ticket reopen window has expired");

    // Custom 24h window -> 25h old ticket rejected
    process.env.TICKET_REOPEN_WINDOW_HOURS = "24";
    const customExpiredTicket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: new Date(fixedNow.getTime() - 25 * 60 * 60 * 1000),
    });
    const customExpiredRes = await request(app)
      .patch(`/api/v1/tickets/${customExpiredTicket.id}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(customExpiredRes.status).toBe(400);

    // Invalid config -> 500 and ticket remains RESOLVED
    process.env.TICKET_REOPEN_WINDOW_HOURS = "-5";
    const invalidCfgTicket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: new Date(fixedNow.getTime() - 1000),
    });
    const invalidCfgRes = await request(app)
      .patch(`/api/v1/tickets/${invalidCfgTicket.id}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(invalidCfgRes.status).toBe(500);
    const afterInvalidCfg = await prisma.ticket.findUniqueOrThrow({
      where: { id: invalidCfgTicket.id },
    });
    expect(afterInvalidCfg.status).toBe(TicketStatus.RESOLVED);

    delete process.env.TICKET_REOPEN_WINDOW_HOURS;

    // Missing resolvedAt -> 400
    const missingTsTicket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: null,
    });
    const missingTsRes = await request(app)
      .patch(`/api/v1/tickets/${missingTsTicket.id}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(missingTsRes.status).toBe(400);
    expect(missingTsRes.body.message).toBe(
      "Ticket cannot be reopened without a resolved timestamp"
    );

    // CLOSED ticket -> 400
    const closedTicket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: new Date(fixedNow.getTime() - 1000),
      status: TicketStatus.CLOSED,
    });
    const closedRes = await request(app)
      .patch(`/api/v1/tickets/${closedTicket.id}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(closedRes.status).toBe(400);
    expect(closedRes.body.message).toBe("Invalid ticket status transition");
  });

  it("allows only 1 of 10 simultaneous reopen requests to succeed and records exactly 1 reopen event", async () => {
    const ticket = await seedResolvedTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      resolvedAt: new Date(Date.now() - 60 * 60 * 1000),
    });

    const requests = Array.from({ length: 10 }, (_, idx) =>
      request(app)
        .patch(`/api/v1/tickets/${ticket.id}/status`)
        .set(
          "Authorization",
          `Bearer ${idx % 2 === 0 ? resident1AToken : managerAToken}`
        )
        .send({ status: TicketStatus.IN_PROGRESS, note: `Concurrent reopen ${idx}` })
    );

    const responses = await Promise.all(requests);
    const successes = responses.filter((r) => r.status === 200);
    const failures = responses.filter((r) => r.status === 400 || r.status === 409);
    const serverErrors = responses.filter((r) => r.status >= 500);

    expect(serverErrors).toEqual([]);
    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(9);

    const finalTicket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticket.id },
    });
    expect(finalTicket.status).toBe(TicketStatus.IN_PROGRESS);
    expect(finalTicket.resolvedAt).toBeNull();
    expect(finalTicket.assignedToId).toBe(orgA.technician1.id);

    const reopenEvents = await prisma.ticketEvent.findMany({
      where: {
        ticketId: ticket.id,
        fromStatus: TicketStatus.RESOLVED,
        toStatus: TicketStatus.IN_PROGRESS,
      },
    });
    expect(reopenEvents).toHaveLength(1);
  });
});
