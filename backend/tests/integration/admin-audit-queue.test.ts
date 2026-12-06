import crypto from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { Queue, Worker } from "bullmq";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import { redisConnection } from "../../src/services/attachment-storage";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("NFR-06 & NFR-09 Admin Queue Replay and Audit Log PostgreSQL + Redis Integration", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let adminAToken: string;
  let managerAToken: string;
  let res1AToken: string;
  let adminBToken: string;

  const createdJobIds: string[] = [];

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");

    [adminAToken, managerAToken, res1AToken, adminBToken] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.admin),
      loginAndGetToken(app, orgA.organisationId, orgA.manager),
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
      loginAndGetToken(app, orgB.organisationId, orgB.admin),
    ]);
  });

  afterEach(async () => {
    if (createdJobIds.length > 0) {
      const q = new Queue("attachments", { connection: redisConnection() });
      try {
        for (const jobId of createdJobIds) {
          const j = await q.getJob(jobId);
          if (j) {
            await j.remove();
          }
        }
      } finally {
        await q.close();
        createdJobIds.length = 0;
      }
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("enforces ADMIN-only RBAC and tenant isolation across failed BullMQ job inspection and replay", async () => {
    const ticketA = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
    });
    const ticketB = await createSeededTicket({
      organisationId: orgB.organisationId,
      propertyId: orgB.propertyId,
      unitId: orgB.unitId,
      createdById: orgB.resident1.id,
    });

    const attAId = `att-fail-a-${crypto.randomUUID()}`;
    const attBId = `att-fail-b-${crypto.randomUUID()}`;
    createdJobIds.push(attAId, attBId);

    await prisma.attachment.create({
      data: {
        id: attAId,
        organisationId: orgA.organisationId,
        ticketId: ticketA.id,
        uploaderId: orgA.resident1.id,
        filename: "photoA.png",
        contentType: "image/png",
        size: 100,
        uploadKey: `tenants/${orgA.organisationId}/${attAId}/upload`,
        objectKey: `tenants/${orgA.organisationId}/${attAId}/verified`,
        state: "FAILED",
      },
    });
    await prisma.attachment.create({
      data: {
        id: attBId,
        organisationId: orgB.organisationId,
        ticketId: ticketB.id,
        uploaderId: orgB.resident1.id,
        filename: "photoB.png",
        contentType: "image/png",
        size: 100,
        uploadKey: `tenants/${orgB.organisationId}/${attBId}/upload`,
        objectKey: `tenants/${orgB.organisationId}/${attBId}/verified`,
        state: "FAILED",
      },
    });

    const queue = new Queue("attachments", { connection: redisConnection() });
    let worker: Worker | null = null;
    try {
      let failedCount = 0;
      const bothFailed = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("BullMQ failure timeout")), 5000);
        worker = new Worker(
          "attachments",
          async (job) => {
            if (job.id === attAId || job.id === attBId) {
              throw new Error("Simulated thumbnail failure");
            }
          },
          { connection: redisConnection() }
        );
        worker.on("failed", (job) => {
          if (job && (job.id === attAId || job.id === attBId)) {
            failedCount += 1;
            if (failedCount >= 2) {
              clearTimeout(timer);
              resolve();
            }
          }
        });
      });

      await queue.add(
        "thumbnail",
        { id: attAId, organisationId: orgA.organisationId },
        { jobId: attAId, attempts: 1, removeOnFail: false }
      );
      await queue.add(
        "thumbnail",
        { id: attBId, organisationId: orgB.organisationId },
        { jobId: attBId, attempts: 1, removeOnFail: false }
      );

      await bothFailed;
    } finally {
      if (worker) {
        await (worker as Worker).close();
      }
      await queue.close();
    }

    // MANAGER and RESIDENT are forbidden
    await request(app)
      .get("/api/v1/admin/queues/failed")
      .set("Authorization", `Bearer ${managerAToken}`)
      .expect(403);
    await request(app)
      .post(`/api/v1/admin/queues/attachments/jobs/${attAId}/replay`)
      .set("Authorization", `Bearer ${res1AToken}`)
      .expect(403);

    // Org A Admin sees ONLY Org A's failed job
    const listA = await request(app)
      .get("/api/v1/admin/queues/failed?queue=attachments")
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(listA.status).toBe(200);
    const listAIds = listA.body.jobs.map((j: { id: string }) => j.id);
    expect(listAIds).toContain(attAId);
    expect(listAIds).not.toContain(attBId);

    // Org A Admin cannot replay Org B's failed job (404)
    const crossReplay = await request(app)
      .post(`/api/v1/admin/queues/attachments/jobs/${attBId}/replay`)
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(crossReplay.status).toBe(404);
    const attBAfterCross = await prisma.attachment.findUniqueOrThrow({
      where: { id: attBId },
    });
    expect(attBAfterCross.state).toBe("FAILED");

    // Org A Admin replays Org A's failed job cleanly
    const replayA = await request(app)
      .post(`/api/v1/admin/queues/attachments/jobs/${attAId}/replay`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .set("X-Request-Id", "req-replay-a-1");
    expect(replayA.status).toBe(200);
    expect(replayA.body.attachmentId).toBe(attAId);

    const attAAfterReplay = await prisma.attachment.findUniqueOrThrow({
      where: { id: attAId },
    });
    expect(attAAfterReplay.state).toBe("QUEUED");

    // Replay action is recorded in AuditLog for Org A only
    const auditResA = await request(app)
      .get("/api/v1/admin/audit-logs?action=ADMIN_FAILED_JOB_REPLAYED")
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(auditResA.status).toBe(200);
    expect(auditResA.body.auditLogs).toHaveLength(1);
    expect(auditResA.body.auditLogs[0].entityId).toBe(attAId);
    expect(auditResA.body.auditLogs[0].requestId).toBe("req-replay-a-1");

    const auditResB = await request(app)
      .get("/api/v1/admin/audit-logs?action=ADMIN_FAILED_JOB_REPLAYED")
      .set("Authorization", `Bearer ${adminBToken}`);
    expect(auditResB.status).toBe(200);
    expect(auditResB.body.auditLogs).toHaveLength(0);
  });

  it("records sensitive administrative actions in AuditLog without leaking credentials and isolates audit views per tenant", async () => {
    const skillRes = await request(app)
      .post("/api/v1/skills")
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ name: "Elevator Repair" });
    expect(skillRes.status).toBe(201);

    const ticketA1 = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
    });
    const ticketA2 = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      title: "Dup",
    });

    await request(app)
      .patch(`/api/v1/tickets/${ticketA1.id}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: "TRIAGED" })
      .expect(200);

    await request(app)
      .post(`/api/v1/tickets/${ticketA1.id}/merge`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ duplicateTicketId: ticketA2.id })
      .expect(200);

    await request(app)
      .get("/api/v1/admin/audit-logs")
      .set("Authorization", `Bearer ${managerAToken}`)
      .expect(403);

    const auditA = await request(app)
      .get("/api/v1/admin/audit-logs")
      .set("Authorization", `Bearer ${adminAToken}`);
    expect(auditA.status).toBe(200);

    const actions = auditA.body.auditLogs.map((l: { action: string }) => l.action);
    expect(actions).toContain("AUTH_LOGIN_SUCCESS");
    expect(actions).toContain("SKILL_CREATED");
    expect(actions).toContain("TICKET_STATUS_UPDATED");
    expect(actions).toContain("TICKET_MERGED");

    const serialized = JSON.stringify(auditA.body.auditLogs);
    expect(serialized).not.toContain(orgA.admin.password);
    expect(serialized).not.toContain(adminAToken);

    // Org B Admin sees none of Org A's audit logs
    const auditB = await request(app)
      .get("/api/v1/admin/audit-logs?action=SKILL_CREATED")
      .set("Authorization", `Bearer ${adminBToken}`);
    expect(auditB.status).toBe(200);
    expect(auditB.body.auditLogs).toHaveLength(0);
  });
});
