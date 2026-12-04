import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  listTenantFailedJobs: vi.fn(),
  replayTenantFailedJob: vi.fn(),
  auditCreate: vi.fn(),
  auditFindMany: vi.fn(),
}));

vi.mock("../services/queue-admin.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/queue-admin.service")>();
  return {
    ...actual,
    listTenantFailedJobs: mocks.listTenantFailedJobs,
    replayTenantFailedJob: mocks.replayTenantFailedJob,
  };
});

vi.mock("../config/prisma", () => ({
  prisma: {
    auditLog: {
      create: mocks.auditCreate,
      findMany: mocks.auditFindMany,
    },
  },
}));

import app from "../app";
import { recordAuditLog } from "../services/audit.service";

const SECRET = "admin-routes-unit-secret";

function bearer(role: UserRole, userId = "admin-1", organisationId = "org-1") {
  return `Bearer ${jwt.sign({ organisationId, role }, SECRET, {
    subject: userId,
    algorithm: "HS256",
  })}`;
}

describe("NFR-06 & NFR-09 Admin Queue Replay and Audit Log API", () => {
  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    vi.clearAllMocks();
    mocks.auditCreate.mockResolvedValue({ id: "audit-1" });
    mocks.auditFindMany.mockResolvedValue([]);
    mocks.listTenantFailedJobs.mockResolvedValue({ jobs: [], totalMatching: 0 });
    mocks.replayTenantFailedJob.mockResolvedValue({
      status: "REPLAYED",
      queueName: "attachments",
      jobId: "job-1",
      attachmentId: "att-1",
    });
  });

  it("restricts failed-job inspection, replay, and audit logs strictly to ADMIN role", async () => {
    const unauth = await request(app).get("/api/v1/admin/queues/failed");
    expect(unauth.status).toBe(401);

    for (const deniedRole of [UserRole.MANAGER, UserRole.TECHNICIAN, UserRole.RESIDENT]) {
      const listRes = await request(app)
        .get("/api/v1/admin/queues/failed")
        .set("Authorization", bearer(deniedRole));
      expect(listRes.status).toBe(403);

      const replayRes = await request(app)
        .post("/api/v1/admin/queues/attachments/jobs/job-1/replay")
        .set("Authorization", bearer(deniedRole));
      expect(replayRes.status).toBe(403);

      const auditRes = await request(app)
        .get("/api/v1/admin/audit-logs")
        .set("Authorization", bearer(deniedRole));
      expect(auditRes.status).toBe(403);
    }
  });

  it("lists tenant-scoped failed jobs and executes controlled replay with audit logging", async () => {
    mocks.listTenantFailedJobs.mockResolvedValueOnce({
      totalMatching: 1,
      jobs: [
        {
          id: "att-1",
          queueName: "attachments",
          name: "thumbnail",
          state: "failed",
          attemptsMade: 4,
          failedReason: "S3 timeout",
          timestamp: 1700000000000,
          finishedOn: 1700000005000,
          data: { attachmentId: "att-1", organisationId: "org-1" },
        },
      ],
    });

    const listRes = await request(app)
      .get("/api/v1/admin/queues/failed?queue=attachments")
      .set("Authorization", bearer(UserRole.ADMIN, "admin-1", "org-1"));
    expect(listRes.status).toBe(200);
    expect(listRes.body.jobs).toHaveLength(1);
    expect(mocks.listTenantFailedJobs).toHaveBeenCalledWith({
      organisationId: "org-1",
      queueName: "attachments",
      start: 0,
      limit: 25,
    });

    // Cross-tenant or missing job returns 404
    mocks.replayTenantFailedJob.mockResolvedValueOnce({ status: "NOT_FOUND" });
    const missingRes = await request(app)
      .post("/api/v1/admin/queues/attachments/jobs/foreign-job/replay")
      .set("Authorization", bearer(UserRole.ADMIN, "admin-1", "org-1"));
    expect(missingRes.status).toBe(404);

    // Valid replay records AuditLog with requestId
    const okRes = await request(app)
      .post("/api/v1/admin/queues/attachments/jobs/job-1/replay")
      .set("Authorization", bearer(UserRole.ADMIN, "admin-1", "org-1"))
      .set("X-Request-Id", "replay-req-1");
    expect(okRes.status).toBe(200);
    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organisationId: "org-1",
          actorId: "admin-1",
          action: "ADMIN_FAILED_JOB_REPLAYED",
          entityType: "BullMQJob",
          entityId: "job-1",
          requestId: "replay-req-1",
        }),
      })
    );
  });

  it("scrubs confidential fields from audit log metadata and returns paginated tenant logs", async () => {
    await recordAuditLog({
      organisationId: "org-1",
      actorId: "admin-1",
      actorRole: "ADMIN",
      action: "SENSITIVE_TEST",
      entityType: "User",
      entityId: "u-1",
      metadata: {
        password: "plaintext-password",
        refreshToken: "rt_plaintext",
        secret: "hmac-secret",
        safeAction: "reset",
      },
    });

    expect(mocks.auditCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          metadata: {
            password: "[REDACTED]",
            refreshToken: "[REDACTED]",
            secret: "[REDACTED]",
            safeAction: "reset",
          },
        }),
      })
    );

    const now = new Date("2026-12-04T12:00:00.000Z");
    mocks.auditFindMany.mockResolvedValueOnce([
      {
        id: "a-2",
        organisationId: "org-1",
        actorId: "admin-1",
        actorRole: "ADMIN",
        action: "ADMIN_FAILED_JOB_REPLAYED",
        entityType: "BullMQJob",
        entityId: "j-2",
        requestId: "req-2",
        metadata: null,
        createdAt: now,
      },
      {
        id: "a-1",
        organisationId: "org-1",
        actorId: "admin-1",
        actorRole: "ADMIN",
        action: "TICKET_MERGED",
        entityType: "Ticket",
        entityId: "t-1",
        requestId: "req-1",
        metadata: null,
        createdAt: now,
      },
    ]);

    const logsRes = await request(app)
      .get("/api/v1/admin/audit-logs?limit=1")
      .set("Authorization", bearer(UserRole.ADMIN, "admin-1", "org-1"));
    expect(logsRes.status).toBe(200);
    expect(logsRes.body.auditLogs).toHaveLength(1);
    expect(logsRes.body.pagination.hasMore).toBe(true);
    expect(typeof logsRes.body.nextCursor).toBe("string");
  });
});
