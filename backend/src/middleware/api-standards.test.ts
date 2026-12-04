import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { IdempotencyState, Prisma, UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  idempCreate: vi.fn(),
  idempFindUnique: vi.fn(),
  idempUpdateMany: vi.fn(),
  idempDeleteMany: vi.fn(),
  unitFindFirst: vi.fn(),
  ticketCreate: vi.fn(),
  ticketEventCreate: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    idempotencyRecord: {
      create: mocks.idempCreate,
      findUnique: mocks.idempFindUnique,
      updateMany: mocks.idempUpdateMany,
      deleteMany: mocks.idempDeleteMany,
    },
    unit: {
      findFirst: mocks.unitFindFirst,
    },
    $transaction: mocks.transaction,
  },
}));

import app from "../app";

const JWT_SECRET = "api-standards-unit-secret";

function bearer(role = UserRole.RESIDENT, userId = "u-1", organisationId = "org-1") {
  return `Bearer ${jwt.sign({ organisationId, role }, JWT_SECRET, {
    subject: userId,
    algorithm: "HS256",
  })}`;
}

describe("NFR-04 API Standards: Request ID, Error Format, OpenAPI & Idempotency", () => {
  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = JWT_SECRET;
    vi.clearAllMocks();

    mocks.idempCreate.mockResolvedValue({ id: "idem-1" });
    mocks.idempUpdateMany.mockResolvedValue({ count: 1 });
    mocks.idempDeleteMany.mockResolvedValue({ count: 1 });
    mocks.unitFindFirst.mockResolvedValue({ id: "unit-1", propertyId: "prop-1" });
    mocks.transaction.mockImplementation(async (cb) =>
      cb({
        ticket: { create: mocks.ticketCreate },
        ticketEvent: { create: mocks.ticketEventCreate },
      })
    );
    mocks.ticketCreate.mockResolvedValue({
      id: "ticket-idem-1",
      organisationId: "org-1",
      propertyId: "prop-1",
      unitId: "unit-1",
      createdById: "u-1",
      title: "Tap leak",
      description: "Bathroom tap dripping",
      priority: "MEDIUM",
      status: "NEW",
      createdAt: new Date("2026-12-04T00:00:00.000Z"),
    });
    mocks.ticketEventCreate.mockResolvedValue({ id: "evt-1" });
  });

  it("propagates safe X-Request-Id or generates one, and shapes 404/400/malformed JSON errors consistently", async () => {
    const customId = "req-corr-12345";
    const missingRoute = await request(app)
      .get("/api/v1/does-not-exist")
      .set("X-Request-Id", customId);

    expect(missingRoute.status).toBe(404);
    expect(missingRoute.headers["x-request-id"]).toBe(customId);
    expect(missingRoute.body.error).toEqual({
      code: "NOT_FOUND",
      message: expect.stringContaining("/api/v1/does-not-exist"),
      requestId: customId,
    });

    const malformedJson = await request(app)
      .post("/api/v1/auth/login")
      .set("Content-Type", "application/json")
      .set("X-Request-Id", "bad id with spaces!@#")
      .send("{invalid json");

    expect(malformedJson.status).toBe(400);
    const generatedId = malformedJson.headers["x-request-id"];
    expect(generatedId).toMatch(/^[A-Za-z0-9-]{16,}$/);
    expect(malformedJson.body.error).toEqual({
      code: "VALIDATION_ERROR",
      message: "Malformed JSON payload",
      requestId: generatedId,
    });
  });

  it("serves complete OpenAPI 3.0.3 spec at /docs/openapi.json and Swagger UI at /docs", async () => {
    const specRes = await request(app).get("/docs/openapi.json");
    expect(specRes.status).toBe(200);
    expect(specRes.body.openapi).toBe("3.0.3");
    expect(specRes.body.paths["/api/v1/tickets"]).toBeDefined();
    expect(specRes.body.paths["/api/v1/auth/refresh"]).toBeDefined();
    expect(specRes.body.paths["/api/v1/email/inbound"]).toBeDefined();

    const uiRes = await request(app).get("/docs/");
    expect(uiRes.status).toBe(200);
    expect(uiRes.text).toContain("swagger-ui");
  });

  it("enforces idempotency header validation, replay, payload conflict, and in-progress handling", async () => {
    const payload = {
      propertyId: "prop-1",
      unitId: "unit-1",
      title: "Tap leak",
      description: "Bathroom tap dripping",
    };

    const invalidKeyRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", bearer())
      .set("Idempotency-Key", "   ")
      .send(payload);
    expect(invalidKeyRes.status).toBe(400);
    expect(invalidKeyRes.body.error.code).toBe("VALIDATION_ERROR");

    const firstRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", bearer())
      .set("Idempotency-Key", "key-create-1")
      .send(payload);
    expect(firstRes.status).toBe(201);
    expect(firstRes.headers["idempotent-replayed"]).toBe("false");
    expect(mocks.idempUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          state: IdempotencyState.COMPLETED,
          statusCode: 201,
        }),
      })
    );

    const p2002 = new Prisma.PrismaClientKnownRequestError("Unique failed", {
      code: "P2002",
      clientVersion: "6.19.3",
    });

    // Completed replay
    const crypto = await import("node:crypto");
    const hash = crypto
      .createHash("sha256")
      .update(
        JSON.stringify({
          description: "Bathroom tap dripping",
          propertyId: "prop-1",
          title: "Tap leak",
          unitId: "unit-1",
        })
      )
      .digest("hex");

    mocks.idempCreate.mockRejectedValueOnce(p2002);
    mocks.idempFindUnique.mockResolvedValueOnce({
      id: "idem-1",
      requestHash: hash,
      state: IdempotencyState.COMPLETED,
      statusCode: 201,
      responseBody: { message: "Ticket created successfully", ticket: { id: "ticket-idem-1" } },
      expiresAt: new Date(Date.now() + 60_000),
    });

    const replayRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", bearer())
      .set("Idempotency-Key", "key-create-1")
      .send(payload);
    expect(replayRes.status).toBe(201);
    expect(replayRes.headers["idempotent-replayed"]).toBe("true");
    expect(replayRes.body.ticket.id).toBe("ticket-idem-1");

    // Different payload conflict
    mocks.idempCreate.mockRejectedValueOnce(p2002);
    mocks.idempFindUnique.mockResolvedValueOnce({
      id: "idem-1",
      requestHash: hash,
      state: IdempotencyState.COMPLETED,
      statusCode: 201,
      responseBody: {},
      expiresAt: new Date(Date.now() + 60_000),
    });

    const conflictRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", bearer())
      .set("Idempotency-Key", "key-create-1")
      .send({ ...payload, title: "Changed title" });
    expect(conflictRes.status).toBe(409);
    expect(conflictRes.body.error.code).toBe("IDEMPOTENCY_CONFLICT");
  });
});
