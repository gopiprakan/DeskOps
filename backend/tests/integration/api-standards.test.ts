import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("NFR-04 API Standards PostgreSQL Integration (Pagination & Idempotency)", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let res1AToken: string;
  let adminBToken: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");

    [res1AToken, adminBToken] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
      loginAndGetToken(app, orgB.organisationId, orgB.admin),
    ]);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("paginates GET /api/v1/tickets deterministically with cursor & limit and rejects malformed cursors", async () => {
    // Create 5 tickets, including two with identical createdAt timestamps to verify stable (createdAt, id) ordering
    const sharedTs = new Date("2026-12-01T10:00:00.000Z");
    await prisma.ticket.createMany({
      data: [
        {
          id: "t-page-1",
          organisationId: orgA.organisationId,
          propertyId: orgA.propertyId,
          unitId: orgA.unitId,
          createdById: orgA.resident1.id,
          title: "Ticket 1",
          description: "Desc 1",
          createdAt: new Date("2026-12-01T08:00:00.000Z"),
        },
        {
          id: "t-page-2",
          organisationId: orgA.organisationId,
          propertyId: orgA.propertyId,
          unitId: orgA.unitId,
          createdById: orgA.resident1.id,
          title: "Ticket 2",
          description: "Desc 2",
          createdAt: new Date("2026-12-01T09:00:00.000Z"),
        },
        {
          id: "t-page-3a",
          organisationId: orgA.organisationId,
          propertyId: orgA.propertyId,
          unitId: orgA.unitId,
          createdById: orgA.resident1.id,
          title: "Ticket 3a",
          description: "Desc 3a",
          createdAt: sharedTs,
        },
        {
          id: "t-page-3b",
          organisationId: orgA.organisationId,
          propertyId: orgA.propertyId,
          unitId: orgA.unitId,
          createdById: orgA.resident1.id,
          title: "Ticket 3b",
          description: "Desc 3b",
          createdAt: sharedTs,
        },
        {
          id: "t-page-5",
          organisationId: orgA.organisationId,
          propertyId: orgA.propertyId,
          unitId: orgA.unitId,
          createdById: orgA.resident1.id,
          title: "Ticket 5",
          description: "Desc 5",
          createdAt: new Date("2026-12-01T11:00:00.000Z"),
        },
      ],
    });

    const page1 = await request(app)
      .get("/api/v1/tickets?limit=2")
      .set("Authorization", `Bearer ${res1AToken}`);
    expect(page1.status).toBe(200);
    expect(page1.body.tickets.map((t: { id: string }) => t.id)).toEqual([
      "t-page-5",
      "t-page-3b",
    ]);
    expect(page1.body.pagination.hasMore).toBe(true);
    expect(typeof page1.body.pagination.nextCursor).toBe("string");

    const page2 = await request(app)
      .get(`/api/v1/tickets?limit=2&cursor=${encodeURIComponent(page1.body.nextCursor)}`)
      .set("Authorization", `Bearer ${res1AToken}`);
    expect(page2.status).toBe(200);
    expect(page2.body.tickets.map((t: { id: string }) => t.id)).toEqual([
      "t-page-3a",
      "t-page-2",
    ]);
    expect(page2.body.pagination.hasMore).toBe(true);

    const page3 = await request(app)
      .get(`/api/v1/tickets?limit=2&cursor=${encodeURIComponent(page2.body.nextCursor)}`)
      .set("Authorization", `Bearer ${res1AToken}`);
    expect(page3.status).toBe(200);
    expect(page3.body.tickets.map((t: { id: string }) => t.id)).toEqual(["t-page-1"]);
    expect(page3.body.pagination.hasMore).toBe(false);
    expect(page3.body.nextCursor).toBeNull();

    const invalidCursor = await request(app)
      .get("/api/v1/tickets?cursor=not-a-valid-cursor")
      .set("Authorization", `Bearer ${res1AToken}`);
    expect(invalidCursor.status).toBe(400);
    expect(invalidCursor.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("enforces tenant-scoped idempotency across retries, payload mismatches, and concurrent bursts", async () => {
    const body = {
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      title: "Idempotent Leak",
      description: "Retry safe ticket creation",
    };

    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app)
          .post("/api/v1/tickets")
          .set("Authorization", `Bearer ${res1AToken}`)
          .set("Idempotency-Key", "burst-key-1")
          .send(body)
      )
    );

    const createdCount = await prisma.ticket.count({
      where: { organisationId: orgA.organisationId },
    });
    expect(createdCount).toBe(1);

    const createdTicket = await prisma.ticket.findFirstOrThrow({
      where: { organisationId: orgA.organisationId },
    });

    for (const res of concurrent) {
      expect([201, 409]).toContain(res.status);
      if (res.status === 201) {
        expect(res.body.ticket.id).toBe(createdTicket.id);
      } else {
        expect(res.body.error.code).toBe("IDEMPOTENCY_IN_PROGRESS");
      }
    }

    // Immediate sequential replay returns cached 201
    const replay = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${res1AToken}`)
      .set("Idempotency-Key", "burst-key-1")
      .send(body);
    expect(replay.status).toBe(201);
    expect(replay.headers["idempotent-replayed"]).toBe("true");
    expect(replay.body.ticket.id).toBe(createdTicket.id);

    // Same key + different body fails with 409 IDEMPOTENCY_CONFLICT
    const mismatch = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${res1AToken}`)
      .set("Idempotency-Key", "burst-key-1")
      .send({ ...body, title: "Modified Title" });
    expect(mismatch.status).toBe(409);
    expect(mismatch.body.error.code).toBe("IDEMPOTENCY_CONFLICT");

    // Org B can use the same Idempotency-Key independently
    const orgBRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${adminBToken}`)
      .set("Idempotency-Key", "burst-key-1")
      .send({
        propertyId: orgB.propertyId,
        unitId: orgB.unitId,
        title: "Org B Same Key",
        description: "Tenant scoped idempotency",
      });
    expect(orgBRes.status).toBe(201);
    expect(orgBRes.body.ticket.id).not.toBe(createdTicket.id);

    // Verify comment idempotency
    const commentSeed = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
    });
    const c1 = await request(app)
      .post(`/api/v1/tickets/${commentSeed.id}/comments`)
      .set("Authorization", `Bearer ${res1AToken}`)
      .set("Idempotency-Key", "comment-key-1")
      .send({ body: "Once only" });
    const c2 = await request(app)
      .post(`/api/v1/tickets/${commentSeed.id}/comments`)
      .set("Authorization", `Bearer ${res1AToken}`)
      .set("Idempotency-Key", "comment-key-1")
      .send({ body: "Once only" });
    expect(c1.status).toBe(201);
    expect(c2.status).toBe(201);
    expect(c2.body.comment.id).toBe(c1.body.comment.id);
    expect(
      await prisma.ticketComment.count({ where: { ticketId: commentSeed.id } })
    ).toBe(1);
  });
});
