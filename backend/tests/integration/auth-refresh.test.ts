import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import { hashRefreshToken } from "../../src/services/refresh-token.service";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

describe("NFR-07 Refresh Token Rotation, Reuse Detection & Tenant Isolation Integration", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("stores only hashed refresh tokens, rotates tokens, and revokes the full family upon token reuse", async () => {
    const loginRes = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgA.organisationId,
      email: orgA.admin.email,
      password: orgA.admin.password,
    });
    expect(loginRes.status).toBe(200);

    const refresh1 = loginRes.body.refreshToken as string;
    const hash1 = hashRefreshToken(refresh1);

    const stored1 = await prisma.refreshToken.findUnique({
      where: { tokenHash: hash1 },
    });
    expect(stored1).not.toBeNull();
    expect(stored1?.tokenHash).not.toBe(refresh1);
    expect(stored1?.revokedAt).toBeNull();

    // Rotate refresh1 -> refresh2
    const rotateRes = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: refresh1,
      organisationId: orgA.organisationId,
    });
    expect(rotateRes.status).toBe(200);

    const refresh2 = rotateRes.body.refreshToken as string;
    expect(refresh2).not.toBe(refresh1);

    const oldRowAfterRotate = await prisma.refreshToken.findUnique({
      where: { tokenHash: hash1 },
    });
    expect(oldRowAfterRotate?.revokedAt).not.toBeNull();
    expect(oldRowAfterRotate?.replacedByTokenId).toBeTruthy();

    // Replay attack: reuse old refresh1 -> triggers 401 AND revokes refresh2 in the same family
    const replayRes = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: refresh1,
    });
    expect(replayRes.status).toBe(401);

    const stolenVictimAttempt = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: refresh2,
    });
    expect(stolenVictimAttempt.status).toBe(401);

    const activeInFamily = await prisma.refreshToken.count({
      where: {
        organisationId: orgA.organisationId,
        familyId: stored1!.familyId,
        revokedAt: null,
      },
    });
    expect(activeInFamily).toBe(0);
  });

  it("rejects expired refresh tokens, enforces cross-tenant token isolation, and supports logout revocation", async () => {
    const loginA = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgA.organisationId,
      email: orgA.resident1.email,
      password: orgA.resident1.password,
    });
    const loginB = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgB.organisationId,
      email: orgB.admin.email,
      password: orgB.admin.password,
    });

    const accessB = loginB.body.accessToken as string;
    const refreshA = loginA.body.refreshToken as string;

    // Cross-tenant refresh probe fails with 404
    const crossRefresh = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: refreshA,
      organisationId: orgB.organisationId,
    });
    expect(crossRefresh.status).toBe(404);

    // Org B admin cannot revoke Org A resident's refresh token
    const crossLogout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Authorization", `Bearer ${accessB}`)
      .send({ refreshToken: refreshA });
    expect(crossLogout.status).toBe(404);

    // Org A resident logs out with own token
    const okLogout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Authorization", `Bearer ${loginA.body.accessToken}`)
      .send({ refreshToken: refreshA });
    expect(okLogout.status).toBe(200);
    expect(okLogout.body.revokedSessions).toBe(1);

    // Refresh after logout fails
    const postLogoutRefresh = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: refreshA,
    });
    expect(postLogoutRefresh.status).toBe(401);

    // Expired refresh token fails
    const expiredLogin = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgA.organisationId,
      email: orgA.manager.email,
      password: orgA.manager.password,
    });
    const expiredToken = expiredLogin.body.refreshToken as string;
    await prisma.refreshToken.update({
      where: { tokenHash: hashRefreshToken(expiredToken) },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });

    const expiredRefresh = await request(app).post("/api/v1/auth/refresh").send({
      refreshToken: expiredToken,
    });
    expect(expiredRefresh.status).toBe(401);
  });

  it("allows at most 1 rotation under 10 concurrent refresh requests and revokes the family on race", async () => {
    const loginRes = await request(app).post("/api/v1/auth/login").send({
      organisationId: orgA.organisationId,
      email: orgA.technician1.email,
      password: orgA.technician1.password,
    });
    const rawRefresh = loginRes.body.refreshToken as string;
    const hash = hashRefreshToken(rawRefresh);
    const initialRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hash },
    });

    const raceResponses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app).post("/api/v1/auth/refresh").send({ refreshToken: rawRefresh })
      )
    );

    const successes = raceResponses.filter((r) => r.status === 200);
    const failures = raceResponses.filter((r) => r.status === 401);

    expect(successes).toHaveLength(1);
    expect(failures).toHaveLength(9);

    // Concurrent replay triggers family revocation
    const activeLeft = await prisma.refreshToken.count({
      where: {
        organisationId: orgA.organisationId,
        familyId: initialRow.familyId,
        revokedAt: null,
      },
    });
    expect(activeLeft).toBe(0);
  });
});
