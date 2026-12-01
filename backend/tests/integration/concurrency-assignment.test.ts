import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { TicketStatus } from "@prisma/client";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("AC-1.2 PostgreSQL 20 Simultaneous Technician Assignments", () => {
  let org: OrgFixture;
  let adminToken: string;
  let triagedTicketId: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    org = await seedOrganisationFixture("Concurrency");
    adminToken = await loginAndGetToken(app, org.organisationId, org.admin);

    const ticket = await createSeededTicket({
      organisationId: org.organisationId,
      propertyId: org.propertyId,
      unitId: org.unitId,
      createdById: org.resident1.id,
      status: TicketStatus.TRIAGED,
      title: "Concurrency Target Ticket",
    });

    triagedTicketId = ticket.id;
  });

  afterAll(async () => {
    await cleanTestDatabase();
    await prisma.$disconnect();
  });

  it("allows exactly 1 of 20 simultaneous assignment requests to succeed and records exactly 1 assignment event", async () => {
    const requests = Array.from({ length: 20 }, (_, index) => {
      const targetTechnicianId =
        index % 2 === 0 ? org.technician1.id : org.technician2.id;

      return request(app)
        .patch(`/api/v1/tickets/${triagedTicketId}/assign`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ technicianId: targetTechnicianId });
    });

    const responses = await Promise.all(requests);
    const statuses = responses.map((r) => r.status);

    const okResponses = responses.filter((r) => r.status === 200);
    const conflictResponses = responses.filter((r) => r.status === 409);
    const unexpectedStatuses = statuses.filter((s) => s !== 200 && s !== 409);

    expect(unexpectedStatuses).toEqual([]);
    expect(okResponses).toHaveLength(1);
    expect(conflictResponses).toHaveLength(19);

    const winningTechnicianId = okResponses[0].body.technician.id;
    expect([org.technician1.id, org.technician2.id]).toContain(
      winningTechnicianId
    );

    const finalTicket = await prisma.ticket.findUniqueOrThrow({
      where: { id: triagedTicketId },
    });
    expect(finalTicket.status).toBe(TicketStatus.ASSIGNED);
    expect(finalTicket.assignedToId).toBe(winningTechnicianId);

    const assignmentEvents = await prisma.ticketEvent.findMany({
      where: {
        ticketId: triagedTicketId,
        toStatus: TicketStatus.ASSIGNED,
      },
    });
    expect(assignmentEvents).toHaveLength(1);
    expect(assignmentEvents[0].organisationId).toBe(org.organisationId);
  });
});
