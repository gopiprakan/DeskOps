import { Queue } from "bullmq";
import { prisma } from "../config/prisma";
import { enqueueAttachment, redisConnection } from "./attachment-storage";

export const MANAGED_QUEUES = ["attachments", "attachments-dlq"] as const;
export type ManagedQueueName = (typeof MANAGED_QUEUES)[number];

export interface FailedJobSummary {
  id: string;
  queueName: ManagedQueueName;
  name: string;
  state: string;
  attemptsMade: number;
  failedReason: string | null;
  timestamp: number;
  finishedOn: number | null;
  data: {
    attachmentId: string | null;
    organisationId: string;
  };
}

export function isManagedQueueName(name: string): name is ManagedQueueName {
  return (MANAGED_QUEUES as readonly string[]).includes(name);
}

export function openManagedQueue(queueName: ManagedQueueName): Queue {
  return new Queue(queueName, { connection: redisConnection() });
}

export async function listTenantFailedJobs(params: {
  organisationId: string;
  queueName: ManagedQueueName;
  start: number;
  limit: number;
}): Promise<{ jobs: FailedJobSummary[]; totalMatching: number }> {
  const queue = openManagedQueue(params.queueName);
  try {
    const rawJobs =
      params.queueName === "attachments"
        ? await queue.getFailed(0, 200)
        : await queue.getJobs(["waiting", "delayed", "failed"], 0, 200);

    const tenantJobs = rawJobs.filter(
      (job) =>
        job?.data &&
        typeof job.data === "object" &&
        (job.data as { organisationId?: unknown }).organisationId ===
          params.organisationId
    );

    const slice = tenantJobs.slice(params.start, params.start + params.limit);
    const summaries: FailedJobSummary[] = await Promise.all(
      slice.map(async (job) => {
        const data = job.data as { id?: unknown; organisationId: string };
        return {
          id: String(job.id ?? ""),
          queueName: params.queueName,
          name: job.name,
          state:
            params.queueName === "attachments"
              ? "failed"
              : String(await job.getState()),
          attemptsMade: job.attemptsMade,
          failedReason:
            typeof job.failedReason === "string"
              ? job.failedReason
              : typeof (job.data as { failedReason?: unknown }).failedReason === "string"
                ? ((job.data as { failedReason: string }).failedReason)
                : null,
          timestamp: job.timestamp,
          finishedOn: job.finishedOn ?? null,
          data: {
            attachmentId: typeof data.id === "string" ? data.id : null,
            organisationId: data.organisationId,
          },
        };
      })
    );

    return {
      jobs: summaries,
      totalMatching: tenantJobs.length,
    };
  } finally {
    await queue.close();
  }
}

export type ReplayJobResult =
  | { status: "NOT_FOUND" }
  | { status: "INVALID_STATE"; currentState: string }
  | { status: "REPLAYED"; queueName: ManagedQueueName; jobId: string; attachmentId: string | null };

export async function replayTenantFailedJob(params: {
  organisationId: string;
  queueName: ManagedQueueName;
  jobId: string;
}): Promise<ReplayJobResult> {
  const queue = openManagedQueue(params.queueName);
  try {
    const job = await queue.getJob(params.jobId);
    if (!job) {
      return { status: "NOT_FOUND" };
    }

    const data = job.data as { id?: unknown; organisationId?: unknown } | undefined;
    if (!data || data.organisationId !== params.organisationId) {
      return { status: "NOT_FOUND" };
    }

    const attachmentId = typeof data.id === "string" ? data.id : null;

    if (params.queueName === "attachments") {
      const currentState = String(await job.getState());
      if (currentState !== "failed") {
        return { status: "INVALID_STATE", currentState };
      }

      if (attachmentId) {
        await prisma.attachment.updateMany({
          where: {
            id: attachmentId,
            organisationId: params.organisationId,
            state: "FAILED",
          },
          data: { state: "QUEUED" },
        });
      }

      await job.retry("failed");
      return {
        status: "REPLAYED",
        queueName: params.queueName,
        jobId: params.jobId,
        attachmentId,
      };
    }

    // Controlled replay from dead-letter queue back to primary attachments queue
    if (attachmentId) {
      await prisma.attachment.updateMany({
        where: {
          id: attachmentId,
          organisationId: params.organisationId,
          state: "FAILED",
        },
        data: { state: "QUEUED" },
      });

      const primaryQueue = openManagedQueue("attachments");
      try {
        const existingPrimaryJob = await primaryQueue.getJob(attachmentId);
        if (existingPrimaryJob) {
          const primaryState = String(await existingPrimaryJob.getState());
          if (primaryState === "failed" || primaryState === "completed") {
            await existingPrimaryJob.remove();
          }
        }
      } finally {
        await primaryQueue.close();
      }

      await enqueueAttachment(attachmentId, params.organisationId);
    }

    await job.remove();
    return {
      status: "REPLAYED",
      queueName: params.queueName,
      jobId: params.jobId,
      attachmentId,
    };
  } finally {
    await queue.close();
  }
}
