import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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

describe("Tenant Lookups & Database-Aggregated Ticket Metrics (PostgreSQL Integration)", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let orgAAdminToken: string;
  let orgAManagerToken: string;
  let orgAResidentToken: string;
  let orgATechToken: string;
  let orgBAdminToken: string;
  let propA2Id: string;
  let unitA2Id: string;
  let skillA2Id: string;

  beforeAll(async () => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");

    const propA2 = await prisma.property.create({
      data: {
        organisationId: orgA.organisationId,
        name: "North Annex",
        address: "200 North Ave",
      },
    });
    propA2Id = propA2.id;

    const unitA2 = await prisma.unit.create({
      data: {
        organisationId: orgA.organisationId,
        propertyId: propA2.id,
        unitNumber: "A2-205",
      },
    });
    unitA2Id = unitA2.id;

    const skillA2 = await prisma.skill.create({
      data: {
        organisationId: orgA.organisationId,
        name: "Electrical",
      },
    });
    skillA2Id = skillA2.id;

    // Give tech1 coverage for property A + skill1, and tech2 coverage ONLY for propA2 + skillA2
    await prisma.technicianProfile.update({
      where: { id: orgA.technician2.profileId },
      data: { availability: true },
    });
    await prisma.technicianPropertyCoverage.deleteMany({
      where: {
        organisationId: orgA.organisationId,
        technicianProfileId: orgA.technician2.profileId,
      },
    });
    await prisma.technicianPropertyCoverage.create({
      data: {
        organisationId: orgA.organisationId,
        technicianProfileId: orgA.technician2.profileId,
        propertyId: propA2.id,
      },
    });
    await prisma.technicianSkill.create({
      data: {
        organisationId: orgA.organisationId,
        technicianProfileId: orgA.technician2.profileId,
        skillId: skillA2.id,
      },
    });

    orgAAdminToken = await loginAndGetToken(app, orgA.organisationId, orgA.admin);
    orgAManagerToken = await loginAndGetToken(app, orgA.organisationId, orgA.manager);
    orgAResidentToken = await loginAndGetToken(app, orgA.organisationId, orgA.resident1);
    orgATechToken = await loginAndGetToken(app, orgA.organisationId, orgA.technician1);
    orgBAdminToken = await loginAndGetToken(app, orgB.organisationId, orgB.admin);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("scopes properties and property-filtered units to caller organisation and rejects foreign properties with 404", async () => {
    const propsRes = await request(app)
      .get("/api/v1/properties")
      .set("Authorization", `Bearer ${orgAResidentToken}`);

    expect(propsRes.status).toBe(200);
    expect(propsRes.body.properties).toHaveLength(2);
    expect(propsRes.body.properties.map((p: { id: string }) => p.id)).not.toContain(
      orgB.propertyId
    );

    const unitsRes = await request(app)
      .get(`/api/v1/units?propertyId=${propA2Id}`)
      .set("Authorization", `Bearer ${orgAResidentToken}`);

    expect(unitsRes.status).toBe(200);
    expect(unitsRes.body.units).toHaveLength(1);
    expect(unitsRes.body.units[0].id).toBe(unitA2Id);

    const crossTenantUnits = await request(app)
      .get(`/api/v1/units?propertyId=${orgB.propertyId}`)
      .set("Authorization", `Bearer ${orgAResidentToken}`);

    expect(crossTenantUnits.status).toBe(404);
  });

  it("enforces role permissions on /technicians and filters technicians by ticket eligibility", async () => {
    const residentDenied = await request(app)
      .get("/api/v1/technicians")
      .set("Authorization", `Bearer ${orgAResidentToken}`);
    expect(residentDenied.status).toBe(403);

    const techDenied = await request(app)
      .get("/api/v1/technicians")
      .set("Authorization", `Bearer ${orgATechToken}`);
    expect(techDenied.status).toBe(403);

    const ticket = await prisma.ticket.create({
      data: {
        organisationId: orgA.organisationId,
        propertyId: propA2Id,
        unitId: unitA2Id,
        createdById: orgA.resident1.id,
        requiredSkillId: skillA2Id,
        status: TicketStatus.NEW,
        priority: TicketPriority.HIGH,
        title: "Breaker panel inspection",
        description: "Voltage trip in North Annex",
      },
    });

    const eligibleRes = await request(app)
      .get(`/api/v1/technicians?eligibleForTicketId=${ticket.id}`)
      .set("Authorization", `Bearer ${orgAManagerToken}`);

    expect(eligibleRes.status).toBe(200);
    expect(eligibleRes.body.technicians).toHaveLength(1);
    expect(eligibleRes.body.technicians[0].userId).toBe(orgA.technician2.id);
    expect(eligibleRes.body.technicians[0].eligible).toBe(true);

    const foreignTicketLookup = await request(app)
      .get(`/api/v1/technicians?eligibleForTicketId=${ticket.id}`)
      .set("Authorization", `Bearer ${orgBAdminToken}`);
    expect(foreignTicketLookup.status).toBe(404);
  });

  it("computes accurate ticket metrics across more than 100 tickets without pagination truncation", async () => {
    const rows = Array.from({ length: 105 }, (_, idx) => ({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: idx < 90 ? orgA.resident1.id : orgA.resident2.id,
      status: idx < 95 ? TicketStatus.NEW : TicketStatus.RESOLVED,
      priority: idx < 10 ? TicketPriority.URGENT : TicketPriority.MEDIUM,
      isTemperatureControlled: idx < 3,
      title: `Bulk ticket ${idx + 1}`,
      description: `Bulk metric aggregation test ${idx + 1}`,
    }));

    await prisma.ticket.createMany({ data: rows });

    const adminMetrics = await request(app)
      .get("/api/v1/tickets/metrics")
      .set("Authorization", `Bearer ${orgAAdminToken}`);

    expect(adminMetrics.status).toBe(200);
    expect(adminMetrics.body.metrics.total).toBe(105);
    expect(adminMetrics.body.metrics.open).toBe(95);
    expect(adminMetrics.body.metrics.resolved).toBe(10);
    expect(adminMetrics.body.metrics.closed).toBe(0);
    expect(adminMetrics.body.metrics.highUrgentOpen).toBe(10);
    expect(adminMetrics.body.metrics.tempControlledOpen).toBe(3);

    const residentMetrics = await request(app)
      .get("/api/v1/tickets/metrics")
      .set("Authorization", `Bearer ${orgAResidentToken}`);

    expect(residentMetrics.status).toBe(200);
    expect(residentMetrics.body.metrics.total).toBe(90);
    expect(residentMetrics.body.metrics.open).toBe(90);
  });
});
