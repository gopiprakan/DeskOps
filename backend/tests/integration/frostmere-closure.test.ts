import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  seedOrganisationFixture,
} from "./helpers";
import type { OrgFixture } from "./helpers";

describe("FR-1.08 Frostmere closure", () => {
  let org: OrgFixture;
  let authorization: string;

  beforeAll(() => assertIntegrationEnv());
  beforeEach(async () => {
    await cleanTestDatabase();
    org = await seedOrganisationFixture("Frostmere");
    authorization = "Bearer " + await loginAndGetToken(app, org.organisationId, org.manager);
  });
  afterAll(async () => {
    await cleanTestDatabase();
    await prisma.$disconnect();
  });

  async function resolvedTicket(controlled: boolean) {
    const ticket = await createSeededTicket({
      organisationId: org.organisationId,
      propertyId: org.propertyId,
      unitId: org.unitId,
      createdById: org.resident1.id,
      status: "RESOLVED",
    });
    if (controlled) {
      await prisma.ticket.update({
        where: { id: ticket.id },
        data: { isTemperatureControlled: true, temperatureZone: "Cold bay", temperatureReading: -18 },
      });
    }
    return ticket.id;
  }

  function comment(id: string, temperatureReading?: number, isFollowUpCheck = false) {
    return request(app).post(`/api/v1/tickets/${id}/comments`)
      .set("Authorization", authorization)
      .send({ body: "Follow-up inspection", temperatureReading, isFollowUpCheck })
      .expect(201);
  }

  function close(id: string) {
    return request(app).patch(`/api/v1/tickets/${id}/status`)
      .set("Authorization", authorization).send({ status: "CLOSED" });
  }

  it("rejects closure with only an initial reading, a plain comment and a different ticket's follow-up", async () => {
    const id = await resolvedTicket(true);
    await comment(id);
    await comment(id, -16);
    await comment(await resolvedTicket(true), -17, true);
    const result = await close(id);
    expect(result.status).toBe(400);
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "RESOLVED", closedAt: null,
    });
    expect(await prisma.ticketEvent.count({ where: { ticketId: id, toStatus: "CLOSED" } })).toBe(0);
  });

  it("requires staff and a reading to mark a comment as a follow-up check", async () => {
    const id = await resolvedTicket(true);
    const path = `/api/v1/tickets/${id}/comments`;
    const resident = await loginAndGetToken(app, org.organisationId, org.resident1);
    await request(app).post(path).set("Authorization", "Bearer " + resident)
      .send({ body: "Resident observation", temperatureReading: -18, isFollowUpCheck: true }).expect(403);
    await request(app).post(path).set("Authorization", authorization)
      .send({ body: "Missing reading", isFollowUpCheck: true }).expect(400);
    expect(await prisma.ticketComment.count({ where: { ticketId: id } })).toBe(0);
  });

  it("accepts a recorded zero-degree follow-up", async () => {
    const id = await resolvedTicket(true);
    await comment(id, 0, true);
    await close(id).expect(200);
    expect(await prisma.ticketEvent.count({ where: { ticketId: id, toStatus: "CLOSED" } })).toBe(1);
  });

  it("closes an ordinary ticket without a temperature comment", async () => {
    await close(await resolvedTicket(false)).expect(200);
  });

  it("keeps a controlled duplicate open until its own reading is recorded", async () => {
    const target = await resolvedTicket(false);
    const duplicate = await resolvedTicket(true);
    await comment(target, 1, true);
    const merge = () => request(app).post(`/api/v1/tickets/${target}/merge`)
      .set("Authorization", authorization).send({ duplicateTicketId: duplicate });
    const first = await merge();
    expect(first.status).toBe(400);
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id: duplicate } })).toMatchObject({
      status: "RESOLVED", mergedIntoTicketId: null,
    });
    await comment(duplicate, -18.5, true);
    await merge().expect(200);
    expect(await prisma.ticket.findUniqueOrThrow({ where: { id: duplicate } })).toMatchObject({
      status: "CLOSED", mergedIntoTicketId: target,
    });
  });
});
