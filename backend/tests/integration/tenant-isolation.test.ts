import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { TicketStatus } from "@prisma/client";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  runWithTenantContext,
  TenantScopeError,
} from "../../src/config/tenant-context";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("AC-1.1 PostgreSQL Multi-Tenant Isolation & RBAC Integration", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;

  let adminAToken: string;
  let managerAToken: string;
  let tech1AToken: string;
  let tech2AToken: string;
  let resident1AToken: string;
  let resident2AToken: string;
  let adminBToken: string;

  let ticketANewId: string;
  let ticketATriagedId: string;
  let ticketAAssignedToTech1Id: string;
  let ticketARes2Id: string;

  let ticketBNewId: string;
  let ticketBTriagedId: string;
  let ticketBAssignedId: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();

    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");

    [
      adminAToken,
      managerAToken,
      tech1AToken,
      tech2AToken,
      resident1AToken,
      resident2AToken,
      adminBToken,
    ] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.admin),
      loginAndGetToken(app, orgA.organisationId, orgA.manager),
      loginAndGetToken(app, orgA.organisationId, orgA.technician1),
      loginAndGetToken(app, orgA.organisationId, orgA.technician2),
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
      loginAndGetToken(app, orgA.organisationId, orgA.resident2),
      loginAndGetToken(app, orgB.organisationId, orgB.admin),
    ]);

    const tANew = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      status: TicketStatus.NEW,
      title: "OrgA Res1 New",
    });
    const tATriaged = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      status: TicketStatus.TRIAGED,
      title: "OrgA Triaged",
    });
    const tAAssigned = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      status: TicketStatus.ASSIGNED,
      title: "OrgA Assigned Tech1",
    });
    const tARes2 = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident2.id,
      status: TicketStatus.NEW,
      title: "OrgA Res2 Ticket",
    });

    const tBNew = await createSeededTicket({
      organisationId: orgB.organisationId,
      propertyId: orgB.propertyId,
      unitId: orgB.unitId,
      createdById: orgB.resident1.id,
      status: TicketStatus.NEW,
      title: "OrgB New",
    });
    const tBTriaged = await createSeededTicket({
      organisationId: orgB.organisationId,
      propertyId: orgB.propertyId,
      unitId: orgB.unitId,
      createdById: orgB.resident1.id,
      status: TicketStatus.TRIAGED,
      title: "OrgB Triaged",
    });
    const tBAssigned = await createSeededTicket({
      organisationId: orgB.organisationId,
      propertyId: orgB.propertyId,
      unitId: orgB.unitId,
      createdById: orgB.resident1.id,
      assignedToId: orgB.technician1.id,
      status: TicketStatus.ASSIGNED,
      title: "OrgB Assigned",
    });

    ticketANewId = tANew.id;
    ticketATriagedId = tATriaged.id;
    ticketAAssignedToTech1Id = tAAssigned.id;
    ticketARes2Id = tARes2.id;

    ticketBNewId = tBNew.id;
    ticketBTriagedId = tBTriaged.id;
    ticketBAssignedId = tBAssigned.id;
  });

  afterAll(async () => {
    await cleanTestDatabase();
    await prisma.$disconnect();
  });

  it("isolates GET /api/v1/tickets strictly per organisation and intra-org role", async () => {
    const adminARes = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(adminARes.status).toBe(200);
    expect(adminARes.body.count).toBe(4);
    expect(
      adminARes.body.tickets.every(
        (t: any) => t.organisationId === orgA.organisationId
      )
    ).toBe(true);

    const adminBRes = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${adminBToken}`);
    expect(adminBRes.status).toBe(200);
    expect(adminBRes.body.count).toBe(3);
    expect(
      adminBRes.body.tickets.every(
        (t: any) => t.organisationId === orgB.organisationId
      )
    ).toBe(true);

    // Resident 1 only sees tickets created by Resident 1 (3 tickets), never Resident 2's ticket
    const res1List = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${resident1AToken}`);
    expect(res1List.status).toBe(200);
    expect(res1List.body.count).toBe(3);
    const res1Ids = res1List.body.tickets.map((t: any) => t.id);
    expect(res1Ids).not.toContain(ticketARes2Id);
    expect(res1Ids).not.toContain(ticketBNewId);

    // Technician 1 only sees tickets assigned to Technician 1 (1 ticket)
    const tech1List = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${tech1AToken}`);
    expect(tech1List.status).toBe(200);
    expect(tech1List.body.count).toBe(1);
    expect(tech1List.body.tickets[0].id).toBe(ticketAAssignedToTech1Id);

    // Technician 2 has 0 assigned tickets
    const tech2List = await request(app)
      .get("/api/v1/tickets")
      .set("Authorization", `Bearer ${tech2AToken}`);
    expect(tech2List.status).toBe(200);
    expect(tech2List.body.count).toBe(0);
  });

  it("blocks cross-organisation ticket creation with 404 and leaves DB unmodified", async () => {
    const beforeCount = await prisma.ticket.count();

    const crossUnitRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({
        propertyId: orgB.propertyId,
        unitId: orgB.unitId,
        title: "Cross-org probe",
        description: "Should fail with 404",
      });

    expect(crossUnitRes.status).toBe(404);
    expect(crossUnitRes.body.message).toBe("Property or unit not found");

    const crossResidentRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({
        propertyId: orgA.propertyId,
        unitId: orgA.unitId,
        residentId: orgB.residentRecordId,
        title: "Cross-org resident probe",
        description: "Should fail with 404",
      });

    expect(crossResidentRes.status).toBe(404);
    expect(crossResidentRes.body.message).toBe("Resident not found");

    const afterCount = await prisma.ticket.count();
    expect(afterCount).toBe(beforeCount);
  });

  it("blocks cross-organisation status updates and assignments with 404 without modifying Org B data", async () => {
    const statusRes = await request(app)
      .patch(`/api/v1/tickets/${ticketBNewId}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.TRIAGED });

    expect(statusRes.status).toBe(404);
    expect(statusRes.body.message).toBe("Ticket not found");

    const assignTicketBRes = await request(app)
      .patch(`/api/v1/tickets/${ticketBTriagedId}/assign`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ technicianId: orgA.technician1.id });

    expect(assignTicketBRes.status).toBe(404);
    expect(assignTicketBRes.body.message).toBe("Ticket not found");

    const assignTechBToOrgARes = await request(app)
      .patch(`/api/v1/tickets/${ticketATriagedId}/assign`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ technicianId: orgB.technician1.id });

    expect(assignTechBToOrgARes.status).toBe(404);
    expect(assignTechBToOrgARes.body.message).toBe(
      "Available technician not found"
    );

    const orgBTicketNew = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketBNewId },
    });
    const orgBTicketTriaged = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketBTriagedId },
    });
    const orgATicketTriaged = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketATriagedId },
    });

    expect(orgBTicketNew.status).toBe(TicketStatus.NEW);
    expect(orgBTicketTriaged.status).toBe(TicketStatus.TRIAGED);
    expect(orgBTicketTriaged.assignedToId).toBeNull();
    expect(orgATicketTriaged.status).toBe(TicketStatus.TRIAGED);
    expect(orgATicketTriaged.assignedToId).toBeNull();

    const techCrossStatusRes = await request(app)
      .patch(`/api/v1/tickets/${ticketBAssignedId}/status`)
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(techCrossStatusRes.status).toBe(404);
  });

  it("enforces full role-permission lifecycle in PostgreSQL (Resident, Technician, Manager, Admin)", async () => {
    // 1. Technician cannot create ticket
    const techCreate = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({
        propertyId: orgA.propertyId,
        unitId: orgA.unitId,
        title: "Tech Ticket",
        description: "Denied",
      });
    expect(techCreate.status).toBe(403);

    // 2. Resident cannot triage or assign
    const resTriage = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({ status: TicketStatus.TRIAGED });
    expect(resTriage.status).toBe(403);

    const resAssign = await request(app)
      .patch(`/api/v1/tickets/${ticketATriagedId}/assign`)
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send({ technicianId: orgA.technician1.id });
    expect(resAssign.status).toBe(403);

    // 3. Manager triages NEW -> TRIAGED and assigns Technician 1
    const mgrTriage = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.TRIAGED });
    expect(mgrTriage.status).toBe(200);

    const mgrAssign = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/assign`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ technicianId: orgA.technician1.id });
    expect(mgrAssign.status).toBe(200);

    // 4. Manager cannot override work status ASSIGNED -> IN_PROGRESS
    const mgrOverride = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(mgrOverride.status).toBe(403);

    // 5. Technician 2 (not assigned) cannot update Tech 1's ticket
    const tech2Update = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${tech2AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(tech2Update.status).toBe(403);

    // 6. Technician 1 moves ASSIGNED -> IN_PROGRESS -> RESOLVED
    const tech1Start = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(tech1Start.status).toBe(200);

    const tech1Resolve = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({ status: TicketStatus.RESOLVED });
    expect(tech1Resolve.status).toBe(200);

    // 7. Technician 1 cannot close RESOLVED -> CLOSED
    const tech1Close = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({ status: TicketStatus.CLOSED });
    expect(tech1Close.status).toBe(403);

    // 8. Manager closes RESOLVED -> CLOSED
    const mgrClose = await request(app)
      .patch(`/api/v1/tickets/${ticketANewId}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.CLOSED });
    expect(mgrClose.status).toBe(200);

    // 9. Admin can perform work-status override on another assigned ticket
    const adminOverride = await request(app)
      .patch(`/api/v1/tickets/${ticketAAssignedToTech1Id}/status`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ status: TicketStatus.IN_PROGRESS });
    expect(adminOverride.status).toBe(200);

    // Verify resolvedAt and closedAt timestamps were persisted in PostgreSQL
    const closedTicket = await prisma.ticket.findUniqueOrThrow({
      where: { id: ticketANewId },
    });
    expect(closedTicket.status).toBe(TicketStatus.CLOSED);
    expect(closedTicket.resolvedAt).toBeInstanceOf(Date);
    expect(closedTicket.closedAt).toBeInstanceOf(Date);

    // Verify full persisted event timeline via GET /api/v1/tickets/:id/history
    const historyRes = await request(app)
      .get(`/api/v1/tickets/${ticketANewId}/history`)
      .set("Authorization", `Bearer ${resident1AToken}`);
    expect(historyRes.status).toBe(200);
    expect(historyRes.body.count).toBe(6);
    expect(historyRes.body.events.map((e: any) => e.toStatus)).toEqual([
      TicketStatus.NEW,
      TicketStatus.TRIAGED,
      TicketStatus.ASSIGNED,
      TicketStatus.IN_PROGRESS,
      TicketStatus.RESOLVED,
      TicketStatus.CLOSED,
    ]);
  });

  it("enforces tenant isolation and role scoping on GET /tickets/:id, GET /tickets/:id/history, and /auth endpoints", async () => {
    // Cross-org detail and history must return 404
    const crossDetail = await request(app)
      .get(`/api/v1/tickets/${ticketBNewId}`)
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(crossDetail.status).toBe(404);

    const crossHistory = await request(app)
      .get(`/api/v1/tickets/${ticketBNewId}/history`)
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(crossHistory.status).toBe(404);

    // Resident 1 can read own detail (200) without passwordHash leak, but not Resident 2's ticket (403)
    const ownDetail = await request(app)
      .get(`/api/v1/tickets/${ticketANewId}`)
      .set("Authorization", `Bearer ${resident1AToken}`);
    expect(ownDetail.status).toBe(200);
    expect(ownDetail.body.ticket.createdBy).toBeDefined();
    expect(ownDetail.body.ticket.createdBy.passwordHash).toBeUndefined();

    const otherResDetail = await request(app)
      .get(`/api/v1/tickets/${ticketARes2Id}`)
      .set("Authorization", `Bearer ${resident1AToken}`);
    expect(otherResDetail.status).toBe(403);

    const otherResHistory = await request(app)
      .get(`/api/v1/tickets/${ticketARes2Id}/history`)
      .set("Authorization", `Bearer ${resident1AToken}`);
    expect(otherResHistory.status).toBe(403);

    // Technician 1 can read assigned ticket detail & history, but not unassigned ticket
    const techAssignedDetail = await request(app)
      .get(`/api/v1/tickets/${ticketAAssignedToTech1Id}`)
      .set("Authorization", `Bearer ${tech1AToken}`);
    expect(techAssignedDetail.status).toBe(200);

    const techUnassignedDetail = await request(app)
      .get(`/api/v1/tickets/${ticketANewId}`)
      .set("Authorization", `Bearer ${tech1AToken}`);
    expect(techUnassignedDetail.status).toBe(403);

    const tech2AssignedDetail = await request(app)
      .get(`/api/v1/tickets/${ticketAAssignedToTech1Id}`)
      .set("Authorization", `Bearer ${tech2AToken}`);
    expect(tech2AssignedDetail.status).toBe(403);

    // Auth negative & /auth/me checks against PostgreSQL
    const wrongPassLogin = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgA.organisationId,
      email: orgA.admin.email,
      password: "WrongPassword999!",
    });
    expect(wrongPassLogin.status).toBe(401);

    const crossOrgLogin = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgB.organisationId,
      email: orgA.admin.email,
      password: orgA.admin.password,
    });
    expect(crossOrgLogin.status).toBe(401);

    const meRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user).toEqual({
      userId: orgA.admin.id,
      organisationId: orgA.organisationId,
      role: "ADMIN",
    });
  });

  it("enforces middleware-level Prisma query scoping inside async tenant context even without explicit where.organisationId", async () => {
    const orgATicket = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      title: "Scoped Org A Ticket",
    });
    const orgBTicket = await createSeededTicket({
      organisationId: orgB.organisationId,
      propertyId: orgB.propertyId,
      unitId: orgB.unitId,
      createdById: orgB.resident1.id,
      title: "Scoped Org B Ticket",
    });

    // Unauthenticated/system context sees both organisations' tickets (e.g. login/webhook/worker)
    expect(await prisma.ticket.count()).toBe(9);

    await runWithTenantContext(orgA.organisationId, async () => {
      // Nested include queries remain strictly scoped to orgA
      const visible = await prisma.ticket.findMany({
        include: { property: true, unit: true, comments: true },
      });
      expect(visible.length).toBe(5);
      expect(
        visible.every(
          (t) =>
            t.organisationId === orgA.organisationId &&
            t.property.organisationId === orgA.organisationId &&
            t.unit.organisationId === orgA.organisationId
        )
      ).toBe(true);
      expect(visible.map((t) => t.id)).toContain(orgATicket.id);
      expect(visible.map((t) => t.id)).not.toContain(orgBTicket.id);

      const leakedLookup = await prisma.ticket.findFirst({
        where: { id: orgBTicket.id },
      });
      expect(leakedLookup).toBeNull();

      const uniqueCrossTenant = await prisma.ticket.findUnique({
        where: { id: orgBTicket.id },
      });
      expect(uniqueCrossTenant).toBeNull();

      await expect(
        prisma.ticket.create({
          data: {
            organisationId: orgB.organisationId,
            propertyId: orgB.propertyId,
            unitId: orgB.unitId,
            createdById: orgB.resident1.id,
            title: "Disallowed cross-org write",
            description: "Should be blocked by tenant middleware",
          },
        })
      ).rejects.toThrow(TenantScopeError);

      // Nested relation referencing Org B property/unit fails composite FK even if organisationId is injected
      await expect(
        prisma.ticket.create({
          data: {
            organisationId: orgA.organisationId,
            propertyId: orgB.propertyId,
            unitId: orgB.unitId,
            createdById: orgA.resident1.id,
            title: "Disallowed cross-org relation link",
            description: "Should be blocked by composite foreign key",
          },
        })
      ).rejects.toThrow();

      // Single-record update & delete by foreign primary key must fail and leave Org B untouched
      await expect(
        prisma.ticket.update({
          where: { id: orgBTicket.id },
          data: { title: "Tampered by Org A" },
        })
      ).rejects.toThrow();

      await expect(
        prisma.ticket.delete({
          where: { id: orgBTicket.id },
        })
      ).rejects.toThrow();

      const updatedMany = await prisma.ticket.updateMany({
        where: { id: orgBTicket.id },
        data: { title: "Tampered updateMany" },
      });
      expect(updatedMany.count).toBe(0);

      const deletedMany = await prisma.ticket.deleteMany({
        where: { id: orgBTicket.id },
      });
      expect(deletedMany.count).toBe(0);

      // Interactive $transaction inherits tenant scoping automatically
      await prisma.$transaction(async (tx) => {
        const txTickets = await tx.ticket.findMany();
        expect(
          txTickets.every((t) => t.organisationId === orgA.organisationId)
        ).toBe(true);
        expect(txTickets.map((t) => t.id)).not.toContain(orgBTicket.id);

        await expect(
          tx.ticket.update({
            where: { id: orgBTicket.id },
            data: { title: "Tx Tamper" },
          })
        ).rejects.toThrow();
      });
    });

    // Concurrent tenant contexts stay strictly isolated across async awaits
    const [concurrentA, concurrentB] = await Promise.all([
      runWithTenantContext(orgA.organisationId, async () => {
        await Promise.resolve();
        return prisma.ticket.findMany();
      }),
      runWithTenantContext(orgB.organisationId, async () => {
        await Promise.resolve();
        return prisma.ticket.findMany();
      }),
    ]);
    expect(concurrentA.length).toBe(5);
    expect(concurrentB.length).toBe(4);
    expect(
      concurrentA.every((t) => t.organisationId === orgA.organisationId)
    ).toBe(true);
    expect(
      concurrentB.every((t) => t.organisationId === orgB.organisationId)
    ).toBe(true);

    // Org B record remained completely untouched in unauthenticated check
    const orgBVerify = await prisma.ticket.findUniqueOrThrow({
      where: { id: orgBTicket.id },
    });
    expect(orgBVerify.title).toBe("Scoped Org B Ticket");
  });
});
