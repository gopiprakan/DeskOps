import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { TicketStatus } from "@prisma/client";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("PostgreSQL Technician Skills & Property Coverage Integration", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let adminAToken: string;
  let managerAToken: string;
  let tech1AToken: string;
  let resident1AToken: string;
  let secondPropertyAId: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("SkillOrgA");
    orgB = await seedOrganisationFixture("SkillOrgB");

    [adminAToken, managerAToken, tech1AToken, resident1AToken] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.admin),
      loginAndGetToken(app, orgA.organisationId, orgA.manager),
      loginAndGetToken(app, orgA.organisationId, orgA.technician1),
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
    ]);

    const prop2 = await prisma.property.create({
      data: {
        organisationId: orgA.organisationId,
        name: "Uncovered Property",
        address: "200 Uncovered Ave",
      },
    });
    secondPropertyAId = prop2.id;
  });

  afterAll(async () => {
    await cleanTestDatabase();
    await prisma.$disconnect();
  });

  it("manages skills and property coverage with RBAC and cross-tenant isolation", async () => {
    // Resident/Technician cannot create skills or modify coverage
    const techCreateSkill = await request(app)
      .post("/api/v1/skills")
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({ name: "HVAC" });
    expect(techCreateSkill.status).toBe(403);

    // Manager creates HVAC skill
    const createSkillRes = await request(app)
      .post("/api/v1/skills")
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ name: "HVAC" });
    expect(createSkillRes.status).toBe(201);
    const hvacSkillId = createSkillRes.body.skill.id;

    // Cross-tenant skill/property attachment rejected with 404
    const crossSkillRes = await request(app)
      .post(`/api/v1/technicians/${orgA.technician1.id}/skills`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ skillId: orgB.skillId });
    expect(crossSkillRes.status).toBe(404);

    const crossPropRes = await request(app)
      .post(`/api/v1/technicians/${orgA.technician1.id}/coverage`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ propertyId: orgB.propertyId });
    expect(crossPropRes.status).toBe(404);

    // Manager attaches HVAC skill & secondPropertyAId coverage to technician 1
    const addSkillRes = await request(app)
      .post(`/api/v1/technicians/${orgA.technician1.id}/skills`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ skillId: hvacSkillId });
    expect(addSkillRes.status).toBe(201);

    const addCovRes = await request(app)
      .post(`/api/v1/technicians/${orgA.technician1.id}/coverage`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ propertyId: secondPropertyAId });
    expect(addCovRes.status).toBe(201);

    // Technician can inspect own profile showing skills and coverages
    const profileRes = await request(app)
      .get(`/api/v1/technicians/${orgA.technician1.id}`)
      .set("Authorization", `Bearer ${tech1AToken}`);
    expect(profileRes.status).toBe(200);
    expect(profileRes.body.technician.skills.length).toBe(2);
    expect(profileRes.body.technician.propertyCoverages.length).toBe(2);

    const profilePath = `/api/v1/technicians/${orgA.technician1.id}`;
    for (const endpoint of [`${profilePath}/skills/${hvacSkillId}`, `${profilePath}/coverage/${secondPropertyAId}`]) {
      await request(app).delete(endpoint).set("Authorization", `Bearer ${tech1AToken}`).expect(403);
      await request(app).delete(endpoint).set("Authorization", `Bearer ${managerAToken}`).expect(200);
      await request(app).delete(endpoint).set("Authorization", `Bearer ${managerAToken}`).expect(404);
    }
  });

  it("enforces requiredSkillId on creation and skill + property coverage on assignment", async () => {
    // Reject cross-org skill during ticket creation
    const crossCreateRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({
        propertyId: orgA.propertyId,
        unitId: orgA.unitId,
        requiredSkillId: orgB.skillId,
        title: "Cross-org skill probe",
        description: "Must fail with 404",
      });
    expect(crossCreateRes.status).toBe(404);

    // Create ticket requiring orgA.skillId (which technician1 has, technician2 lacks)
    const createRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({
        propertyId: orgA.propertyId,
        unitId: orgA.unitId,
        requiredSkillId: orgA.skillId,
        title: "Main Valve Leak",
        description: "Needs general maintenance skill",
      });
    expect(createRes.status).toBe(201);
    const ticketId = createRes.body.ticket.id;

    // Triage ticket
    const triageRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.TRIAGED });
    expect(triageRes.status).toBe(200);

    // Technician 2 covers propertyId, but lacks orgA.skillId -> 400
    const missingSkillAssign = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ technicianId: orgA.technician2.id });
    expect(missingSkillAssign.status).toBe(400);
    expect(missingSkillAssign.body.message).toBe(
      "Technician lacks the required skill for this ticket"
    );

    // Create a unit on uncovered secondPropertyAId -> Technician 1 has skill, lacks coverage -> 400
    const unit2 = await prisma.unit.create({
      data: {
        organisationId: orgA.organisationId,
        propertyId: secondPropertyAId,
        unitNumber: "201",
      },
    });
    const uncoveredCreate = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({
        propertyId: secondPropertyAId,
        unitId: unit2.id,
        requiredSkillId: orgA.skillId,
        title: "Uncovered Property Ticket",
        description: "Tech 1 does not cover secondPropertyAId",
      });
    expect(uncoveredCreate.status).toBe(201);
    const uncoveredTicketId = uncoveredCreate.body.ticket.id;

    await request(app)
      .patch(`/api/v1/tickets/${uncoveredTicketId}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.TRIAGED });

    const missingCovAssign = await request(app)
      .patch(`/api/v1/tickets/${uncoveredTicketId}/assign`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ technicianId: orgA.technician1.id });
    expect(missingCovAssign.status).toBe(400);
    expect(missingCovAssign.body.message).toBe(
      "Technician does not cover the ticket's property"
    );

    // Verify rejected tickets stayed TRIAGED and unassigned
    const untouched1 = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    const untouched2 = await prisma.ticket.findUniqueOrThrow({ where: { id: uncoveredTicketId } });
    expect(untouched1.status).toBe(TicketStatus.TRIAGED);
    expect(untouched1.assignedToId).toBeNull();
    expect(untouched2.status).toBe(TicketStatus.TRIAGED);
    expect(untouched2.assignedToId).toBeNull();

    // Technician 1 has both coverage (orgA.propertyId) and skill (orgA.skillId) -> 20 concurrent requests -> 1x200, 19x409
    const concurrentReqs = Array.from({ length: 20 }, () =>
      request(app)
        .patch(`/api/v1/tickets/${ticketId}/assign`)
        .set("Authorization", `Bearer ${managerAToken}`)
        .send({ technicianId: orgA.technician1.id })
    );
    const concurrentRes = await Promise.all(concurrentReqs);
    expect(concurrentRes.filter((r) => r.status === 200)).toHaveLength(1);
    expect(concurrentRes.filter((r) => r.status === 409)).toHaveLength(19);
    expect(
      concurrentRes.filter((r) => r.status !== 200 && r.status !== 409)
    ).toEqual([]);

    const finalTicket = await prisma.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(finalTicket.status).toBe(TicketStatus.ASSIGNED);
    expect(finalTicket.assignedToId).toBe(orgA.technician1.id);

    const assignEvents = await prisma.ticketEvent.findMany({
      where: { ticketId, toStatus: TicketStatus.ASSIGNED },
    });
    expect(assignEvents).toHaveLength(1);
  });
});
