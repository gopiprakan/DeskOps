import { beforeEach, describe, expect, it, vi } from "vitest";

const queueMocks = vi.hoisted(() => ({
  getFailed: vi.fn(),
  getJobs: vi.fn(),
  getJob: vi.fn(),
  close: vi.fn(),
  enqueueAttachment: vi.fn(),
  attachmentUpdateMany: vi.fn(),
}));

vi.mock("bullmq", () => ({
  Queue: vi.fn().mockImplementation(function MockQueue() {
    return {
      getFailed: queueMocks.getFailed,
      getJobs: queueMocks.getJobs,
      getJob: queueMocks.getJob,
      close: queueMocks.close,
    };
  }),
}));

vi.mock("./attachment-storage", () => ({
  redisConnection: () => ({ host: "localhost", port: 6379 }),
  enqueueAttachment: queueMocks.enqueueAttachment,
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    attachment: {
      updateMany: queueMocks.attachmentUpdateMany,
    },
  },
}));

import {
  isManagedQueueName,
  listTenantFailedJobs,
  replayTenantFailedJob,
} from "./queue-admin.service";

describe("Queue Admin Service (NFR-06)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queueMocks.close.mockResolvedValue(undefined);
    queueMocks.attachmentUpdateMany.mockResolvedValue({ count: 1 });
    queueMocks.enqueueAttachment.mockResolvedValue(undefined);
  });

  it("validates managed queue names", () => {
    expect(isManagedQueueName("attachments")).toBe(true);
    expect(isManagedQueueName("attachments-dlq")).toBe(true);
    expect(isManagedQueueName("other-queue")).toBe(false);
  });

  it("filters failed jobs strictly by organisationId on primary and DLQ queues", async () => {
    queueMocks.getFailed.mockResolvedValueOnce([
      {
        id: "j-a",
        name: "thumbnail",
        attemptsMade: 4,
        failedReason: "S3 timeout",
        timestamp: 1000,
        finishedOn: 2000,
        data: { id: "att-a", organisationId: "org-a" },
      },
      {
        id: "j-b",
        name: "thumbnail",
        attemptsMade: 4,
        failedReason: "Other org",
        timestamp: 1000,
        finishedOn: 2000,
        data: { id: "att-b", organisationId: "org-b" },
      },
    ]);

    const primaryResult = await listTenantFailedJobs({
      organisationId: "org-a",
      queueName: "attachments",
      start: 0,
      limit: 25,
    });
    expect(primaryResult.totalMatching).toBe(1);
    expect(primaryResult.jobs[0]?.id).toBe("j-a");
    expect(queueMocks.close).toHaveBeenCalledTimes(1);

    queueMocks.getJobs.mockResolvedValueOnce([
      {
        id: "dlq-a",
        name: "thumbnail-dlq",
        attemptsMade: 0,
        timestamp: 1500,
        data: { id: "att-a", organisationId: "org-a", failedReason: "Exhausted retries" },
        getState: vi.fn().mockResolvedValue("waiting"),
      },
    ]);

    const dlqResult = await listTenantFailedJobs({
      organisationId: "org-a",
      queueName: "attachments-dlq",
      start: 0,
      limit: 25,
    });
    expect(dlqResult.totalMatching).toBe(1);
    expect(dlqResult.jobs[0]?.failedReason).toBe("Exhausted retries");
    expect(dlqResult.jobs[0]?.state).toBe("waiting");
  });

  it("enforces tenant ownership, failed state check, and controlled replay on primary and DLQ queues", async () => {
    queueMocks.getJob.mockResolvedValueOnce(null);
    expect(
      await replayTenantFailedJob({
        organisationId: "org-a",
        queueName: "attachments",
        jobId: "missing",
      })
    ).toEqual({ status: "NOT_FOUND" });

    // Cross-tenant job is hidden as NOT_FOUND
    queueMocks.getJob.mockResolvedValueOnce({
      id: "j-b",
      data: { id: "att-b", organisationId: "org-b" },
    });
    expect(
      await replayTenantFailedJob({
        organisationId: "org-a",
        queueName: "attachments",
        jobId: "j-b",
      })
    ).toEqual({ status: "NOT_FOUND" });

    // Non-failed state rejected
    queueMocks.getJob.mockResolvedValueOnce({
      id: "j-active",
      data: { id: "att-a", organisationId: "org-a" },
      getState: vi.fn().mockResolvedValue("active"),
    });
    expect(
      await replayTenantFailedJob({
        organisationId: "org-a",
        queueName: "attachments",
        jobId: "j-active",
      })
    ).toEqual({ status: "INVALID_STATE", currentState: "active" });

    // Primary replay updates attachment state and calls job.retry("failed")
    const retry = vi.fn().mockResolvedValue(undefined);
    queueMocks.getJob.mockResolvedValueOnce({
      id: "j-a",
      data: { id: "att-a", organisationId: "org-a" },
      getState: vi.fn().mockResolvedValue("failed"),
      retry,
    });
    const replayed = await replayTenantFailedJob({
      organisationId: "org-a",
      queueName: "attachments",
      jobId: "j-a",
    });
    expect(replayed).toEqual({
      status: "REPLAYED",
      queueName: "attachments",
      jobId: "j-a",
      attachmentId: "att-a",
    });
    expect(queueMocks.attachmentUpdateMany).toHaveBeenCalledWith({
      where: { id: "att-a", organisationId: "org-a", state: "FAILED" },
      data: { state: "QUEUED" },
    });
    expect(retry).toHaveBeenCalledWith("failed");

    // DLQ replay clears stale failed primary job, re-enqueues on primary queue, and removes DLQ job
    const remove = vi.fn().mockResolvedValue(undefined);
    const removeStalePrimary = vi.fn().mockResolvedValue(undefined);
    queueMocks.getJob
      .mockResolvedValueOnce({
        id: "dlq-1",
        data: { id: "att-a", organisationId: "org-a" },
        remove,
      })
      .mockResolvedValueOnce({
        id: "att-a",
        getState: vi.fn().mockResolvedValue("failed"),
        remove: removeStalePrimary,
      });
    const dlqReplayed = await replayTenantFailedJob({
      organisationId: "org-a",
      queueName: "attachments-dlq",
      jobId: "dlq-1",
    });
    expect(dlqReplayed.status).toBe("REPLAYED");
    expect(removeStalePrimary).toHaveBeenCalledTimes(1);
    expect(queueMocks.enqueueAttachment).toHaveBeenCalledWith("att-a", "org-a");
    expect(remove).toHaveBeenCalledTimes(1);
  });
});
