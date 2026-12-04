import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { TicketStatus, UserRole } from "@prisma/client";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("PostgreSQL Transaction Rollback on TicketEvent Failure", () => {
  let org: OrgFixture;
  let ticketId: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    org = await seedOrganisationFixture("Rollback");

    const ticket = await createSeededTicket({
      organisationId: org.organisationId,
      propertyId: org.propertyId,
      unitId: org.unitId,
      createdById: org.resident1.id,
      status: TicketStatus.NEW,
      title: "Rollback Test Ticket",
    });

    ticketId = ticket.id;
  });

  afterAll(async () => {
    await cleanTestDatabase();
    await prisma.$disconnect();
  });

  it("rolls back the ticket status update when TicketEvent creation fails inside the transaction", async () => {
    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      throw new Error("JWT_ACCESS_SECRET must be set for integration tests");
    }

    // Valid ADMIN JWT whose sub does not reference an existing User row.
    // The ticket update succeeds inside the transaction, then TicketEvent creation
    // fails the PostgreSQL foreign-key constraint on actorId, forcing a rollback.
    const orphanActorToken = jwt.sign(
      { organisationId: org.organisationId, role: UserRole.ADMIN },
      secret,
      {
        subject: "non-existent-actor-id",
        algorithm: "HS256",
        expiresIn: "15m",
      }
    );

    const res = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${orphanActorToken}`)
      .send({ status: TicketStatus.TRIAGED });

    expect(res.status).toBe(500);
    expect(res.body.message).toBe("Ticket status update failed");

    const ticketAfter = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketId },
    });
    expect(ticketAfter.status).toBe(TicketStatus.NEW);

    const eventsAfter = await prisma.ticketEvent.findMany({
      where: { ticketId },
    });
    expect(eventsAfter).toHaveLength(1);
    expect(eventsAfter[0].toStatus).toBe(TicketStatus.NEW);
  });
});
