import { afterAll, beforeAll, describe, expect, it } from "vitest";
import request from "supertest";
import sharp from "sharp";
import { spawn, ChildProcess } from "node:child_process";
import { once } from "node:events";
import { Queue } from "bullmq";
import { CreateBucketCommand, DeleteObjectCommand } from "@aws-sdk/client-s3";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import { putPrivate, redisConnection, storage } from "../../src/services/attachment-storage";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  seedOrganisationFixture,
} from "./helpers";

describe.skipIf(process.env.DESKOPS_LIVE_ATTACHMENTS !== "true")(
  "Attachment Worker Retries, DLQ Replay, and Crash Recovery",
  () => {
    let worker: ChildProcess | undefined;
    let attachmentsQueue: Queue;
    let dlqQueue: Queue;
    let orgA: Awaited<ReturnType<typeof seedOrganisationFixture>>;
    let orgB: Awaited<ReturnType<typeof seedOrganisationFixture>>;
    let adminAToken: string;
    let adminBToken: string;
    let residentAToken: string;
    let ticketId: string;

    async function stopWorker() {
      if (worker && worker.exitCode === null && worker.signalCode === null) {
        const done = once(worker, "exit");
        worker.kill("SIGTERM");
        await Promise.race([
          done,
          new Promise((resolve) => setTimeout(resolve, 4000)),
        ]);
        if (worker.exitCode === null && worker.signalCode === null) {
          worker.kill("SIGKILL");
        }
      }
      worker = undefined;
    }

    function startWorker() {
      worker = spawn(process.execPath, ["dist/workers/attachments.js"], {
        env: process.env,
        stdio: "inherit",
      });
    }

    beforeAll(async () => {
      assertIntegrationEnv();
      if (
        process.env.S3_ENDPOINT !== "http://127.0.0.1:19000" ||
        process.env.S3_BUCKET !== "deskops-attachments-test" ||
        process.env.REDIS_URL !== "redis://127.0.0.1:16379"
      ) {
        throw new Error("Unsafe worker resilience test endpoints");
      }

      await cleanTestDatabase();
      const { client, bucket } = storage();
      try {
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
      } catch {
        // Bucket may already exist from previous live test suite
      } finally {
        client.destroy();
      }

      attachmentsQueue = new Queue("attachments", { connection: redisConnection() });
      dlqQueue = new Queue("attachments-dlq", { connection: redisConnection() });
      await attachmentsQueue.obliterate({ force: true });
      await dlqQueue.obliterate({ force: true });

      orgA = await seedOrganisationFixture("ResilienceA");
      orgB = await seedOrganisationFixture("ResilienceB");
      const ticket = await createSeededTicket({
        organisationId: orgA.organisationId,
        propertyId: orgA.propertyId,
        unitId: orgA.unitId,
        createdById: orgA.resident1.id,
      });
      ticketId = ticket.id;

      adminAToken = await loginAndGetToken(app, orgA.organisationId, orgA.admin);
      adminBToken = await loginAndGetToken(app, orgB.organisationId, orgB.admin);
      residentAToken = await loginAndGetToken(app, orgA.organisationId, orgA.resident1);

      startWorker();
    }, 30_000);

    afterAll(async () => {
      await stopWorker();
      await attachmentsQueue?.close();
      await dlqQueue?.close();
      await prisma.$disconnect();
    }, 15_000);

    it("retries failing jobs, dead-letters to attachments-dlq, and recovers via Admin DLQ replay", async () => {
      const pngBytes = await sharp({
        create: { width: 120, height: 120, channels: 3, background: "#224466" },
      })
        .png()
        .toBuffer();

      const initRes = await request(app)
        .post(`/api/v1/tickets/${ticketId}/attachments`)
        .set("Authorization", `Bearer ${residentAToken}`)
        .send({
          filename: "retry-dlq-test.png",
          contentType: "image/png",
          size: pngBytes.length,
        })
        .expect(201);

      const attachmentId = initRes.body.id as string;
      const uploadPut = await fetch(initRes.body.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(pngBytes.length),
        },
        body: new Uint8Array(pngBytes),
      });
      expect(uploadPut.ok).toBe(true);

      const attachmentRecord = await prisma.attachment.findUniqueOrThrow({
        where: { id: attachmentId },
      });

      // Put verified object, mark QUEUED, then remove S3 object to force genuine worker retries
      await putPrivate(attachmentRecord.objectKey, pngBytes, "image/png");
      await prisma.attachment.update({
        where: { id: attachmentId },
        data: { state: "QUEUED" },
      });
      const { client, bucket } = storage();
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: bucket,
            Key: attachmentRecord.objectKey,
          })
        );
      } finally {
        client.destroy();
      }

      // Enqueue with fast backoff (2 attempts) so worker exercises real retry -> terminal FAILED -> DLQ
      await attachmentsQueue.add(
        "thumbnail",
        { id: attachmentId, organisationId: orgA.organisationId },
        {
          jobId: attachmentId,
          attempts: 2,
          backoff: { type: "fixed", delay: 200 },
          removeOnComplete: false,
          removeOnFail: false,
        }
      );

      let failedRecord = await prisma.attachment.findUniqueOrThrow({
        where: { id: attachmentId },
      });
      for (let i = 0; i < 60 && failedRecord.state !== "FAILED"; i++) {
        await new Promise((r) => setTimeout(r, 250));
        failedRecord = await prisma.attachment.findUniqueOrThrow({
          where: { id: attachmentId },
        });
      }
      expect(failedRecord.state).toBe("FAILED");

      // Confirm DLQ entry exists and is tenant-isolated
      let dlqRes = await request(app)
        .get("/api/v1/admin/queues/failed?queue=attachments-dlq")
        .set("Authorization", `Bearer ${adminAToken}`)
        .expect(200);
      for (let i = 0; i < 20 && dlqRes.body.totalMatching === 0; i++) {
        await new Promise((r) => setTimeout(r, 200));
        dlqRes = await request(app)
          .get("/api/v1/admin/queues/failed?queue=attachments-dlq")
          .set("Authorization", `Bearer ${adminAToken}`)
          .expect(200);
      }
      expect(dlqRes.body.totalMatching).toBe(1);
      const dlqJobId = dlqRes.body.jobs[0].id as string;

      const foreignDlq = await request(app)
        .get("/api/v1/admin/queues/failed?queue=attachments-dlq")
        .set("Authorization", `Bearer ${adminBToken}`)
        .expect(200);
      expect(foreignDlq.body.totalMatching).toBe(0);

      // Restore S3 object and trigger Admin DLQ replay
      await putPrivate(attachmentRecord.objectKey, pngBytes, "image/png");

      await request(app)
        .post(`/api/v1/admin/queues/attachments-dlq/jobs/${dlqJobId}/replay`)
        .set("Authorization", `Bearer ${adminAToken}`)
        .set("Idempotency-Key", `replay-${attachmentId}`)
        .expect(200);

      let recovered = await prisma.attachment.findUniqueOrThrow({
        where: { id: attachmentId },
      });
      for (let i = 0; i < 60 && recovered.state !== "READY"; i++) {
        await new Promise((r) => setTimeout(r, 250));
        recovered = await prisma.attachment.findUniqueOrThrow({
          where: { id: attachmentId },
        });
      }
      expect(recovered.state).toBe("READY");
      expect(recovered.thumbnailKey).toBeTruthy();

      const audit = await prisma.auditLog.findFirst({
        where: {
          organisationId: orgA.organisationId,
          action: "ADMIN_FAILED_JOB_REPLAYED",
          entityId: dlqJobId,
        },
      });
      expect(audit).toBeTruthy();
    }, 45_000);

    it("processes durable queued jobs after worker shutdown and restart (crash recovery)", async () => {
      await stopWorker();

      const pngBytes = await sharp({
        create: { width: 100, height: 100, channels: 3, background: "#008855" },
      })
        .png()
        .toBuffer();

      const initRes = await request(app)
        .post(`/api/v1/tickets/${ticketId}/attachments`)
        .set("Authorization", `Bearer ${residentAToken}`)
        .send({
          filename: "crash-recovery.png",
          contentType: "image/png",
          size: pngBytes.length,
        })
        .expect(201);

      const attachmentId = initRes.body.id as string;
      const uploadPut = await fetch(initRes.body.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "image/png",
          "Content-Length": String(pngBytes.length),
        },
        body: new Uint8Array(pngBytes),
      });
      expect(uploadPut.ok).toBe(true);

      await request(app)
        .post(`/api/v1/tickets/${ticketId}/attachments/${attachmentId}/complete`)
        .set("Authorization", `Bearer ${residentAToken}`)
        .expect(202);

      expect(
        (await prisma.attachment.findUniqueOrThrow({ where: { id: attachmentId } }))
          .state
      ).toBe("QUEUED");

      // Simulate worker restart after outage
      startWorker();

      let processed = await prisma.attachment.findUniqueOrThrow({
        where: { id: attachmentId },
      });
      for (let i = 0; i < 60 && processed.state !== "READY"; i++) {
        await new Promise((r) => setTimeout(r, 250));
        processed = await prisma.attachment.findUniqueOrThrow({
          where: { id: attachmentId },
        });
      }
      expect(processed.state).toBe("READY");
      expect(processed.thumbnailKey).toBeTruthy();
    }, 30_000);
  }
);
