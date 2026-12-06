import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
  refreshCreate: vi.fn(),
  refreshFindUnique: vi.fn(),
  refreshFindFirst: vi.fn(),
  refreshUpdate: vi.fn(),
  refreshUpdateMany: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    user: {
      findUnique: mocks.findUnique,
    },
    refreshToken: {
      create: mocks.refreshCreate,
      findUnique: mocks.refreshFindUnique,
      findFirst: mocks.refreshFindFirst,
      update: mocks.refreshUpdate,
      updateMany: mocks.refreshUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

import app from "../app";
import { hashRefreshToken } from "../services/refresh-token.service";

const TEST_SECRET = "auth-routes-test-secret-at-least-32-chars";

describe("Auth routes", () => {
  const originalSecret = process.env.JWT_ACCESS_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
    delete process.env.REFRESH_TOKEN_TTL_DAYS;
    mocks.refreshCreate.mockResolvedValue({ id: "rt-row-1", familyId: "fam-1" });
    mocks.refreshUpdate.mockResolvedValue({});
    mocks.refreshUpdateMany.mockResolvedValue({ count: 1 });
    mocks.transaction.mockImplementation(async (cb) =>
      cb({
        refreshToken: {
          findUnique: mocks.refreshFindUnique,
          update: mocks.refreshUpdate,
          updateMany: mocks.refreshUpdateMany,
          create: mocks.refreshCreate,
        },
      })
    );
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.JWT_ACCESS_SECRET;
    } else {
      process.env.JWT_ACCESS_SECRET = originalSecret;
    }
    vi.restoreAllMocks();
  });

  it("POST /api/v1/auth/login returns 400 if required fields are missing", async () => {
    const res = await request(app).post("/api/v1/auth/login").send({});
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(
      "Organisation ID, email and password are required"
    );
  });

  it("POST /api/v1/auth/login returns 400 if email is missing", async () => {
    const res = await request(app)
      .post("/api/v1/auth/login")
      .send({ organisationId: "org-1", password: "password123" });
    expect(res.status).toBe(400);
  });

  it("POST /api/v1/auth/login returns 500 when JWT_ACCESS_SECRET is missing", async () => {
    delete process.env.JWT_ACCESS_SECRET;

    const res = await request(app).post("/api/v1/auth/login").send({
      organisationId: "org-1",
      email: "admin@example.com",
      password: "Password123!",
    });

    expect(res.status).toBe(500);
    expect(res.body.message).toBe("Authentication configuration is missing");
  });

  it("POST /api/v1/auth/login returns 401 when user does not exist in organisation", async () => {
    mocks.findUnique.mockResolvedValue(null);

    const res = await request(app).post("/api/v1/auth/login").send({
      organisationId: "org-other",
      email: "admin@example.com",
      password: "Password123!",
    });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Invalid login credentials");
  });

  it("POST /api/v1/auth/login returns 401 when password does not match", async () => {
    const passwordHash = await bcrypt.hash("CorrectPassword123!", 4);
    mocks.findUnique.mockResolvedValue({
      id: "user-1",
      organisationId: "org-1",
      name: "Admin",
      email: "admin@example.com",
      passwordHash,
      role: UserRole.ADMIN,
    });

    const res = await request(app).post("/api/v1/auth/login").send({
      organisationId: "org-1",
      email: "admin@example.com",
      password: "WrongPassword123!",
    });

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Invalid login credentials");
  });

  it("POST /api/v1/auth/login normalizes email and returns signed HS256 JWT on valid credentials", async () => {
    const password = "ValidPassword123!";
    const passwordHash = await bcrypt.hash(password, 4);
    mocks.findUnique.mockResolvedValue({
      id: "user-1",
      organisationId: "org-1",
      name: "Admin User",
      email: "admin@example.com",
      passwordHash,
      role: UserRole.ADMIN,
    });

    const res = await request(app).post("/api/v1/auth/login").send({
      organisationId: " org-1 ",
      email: "  ADMIN@Example.com ",
      password,
    });

    expect(res.status).toBe(200);
    expect(res.body.tokenType).toBe("Bearer");
    expect(typeof res.body.accessToken).toBe("string");
    expect(mocks.findUnique).toHaveBeenCalledWith({
      where: {
        organisationId_email: {
          organisationId: "org-1",
          email: "admin@example.com",
        },
      },
    });

    const decoded = jwt.verify(res.body.accessToken, TEST_SECRET, {
      algorithms: ["HS256"],
    }) as jwt.JwtPayload;
    expect(decoded.sub).toBe("user-1");
    expect(decoded.organisationId).toBe("org-1");
    expect(decoded.role).toBe(UserRole.ADMIN);

    expect(typeof res.body.refreshToken).toBe("string");
    expect(res.body.refreshExpiresIn).toBe(7 * 24 * 60 * 60);
    expect(mocks.refreshCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        organisationId: "org-1",
        userId: "user-1",
        tokenHash: hashRefreshToken(res.body.refreshToken),
      }),
      select: { id: true, familyId: true },
    });
    expect(mocks.refreshCreate.mock.calls[0]?.[0]?.data?.tokenHash).not.toBe(
      res.body.refreshToken
    );
  });

  it("POST /api/v1/auth/refresh rotates valid token and detects reuse & cross-tenant attempts", async () => {
    const raw = "rt_unit_test_token_value_1234567890";
    const storedHash = hashRefreshToken(raw);

    mocks.refreshFindUnique.mockResolvedValueOnce({
      id: "rt-1",
      organisationId: "org-1",
      userId: "user-1",
      familyId: "fam-1",
      tokenHash: storedHash,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: "user-1",
        organisationId: "org-1",
        name: "Admin User",
        email: "admin@example.com",
        role: UserRole.ADMIN,
      },
    });
    mocks.refreshUpdateMany.mockResolvedValueOnce({ count: 1 });
    mocks.refreshCreate.mockResolvedValueOnce({ id: "rt-2", familyId: "fam-1" });

    const okRes = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: raw, organisationId: "org-1" });

    expect(okRes.status).toBe(200);
    expect(typeof okRes.body.accessToken).toBe("string");
    expect(typeof okRes.body.refreshToken).toBe("string");
    expect(okRes.body.refreshToken).not.toBe(raw);

    // Cross-tenant rejection returns 404
    mocks.refreshFindUnique.mockResolvedValueOnce({
      id: "rt-1",
      organisationId: "org-1",
      userId: "user-1",
      familyId: "fam-1",
      tokenHash: storedHash,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: null,
      user: {
        id: "user-1",
        organisationId: "org-1",
        name: "Admin User",
        email: "admin@example.com",
        role: UserRole.ADMIN,
      },
    });
    const crossTenantRes = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: raw, organisationId: "org-2" });
    expect(crossTenantRes.status).toBe(404);

    // Reuse detection revokes whole family
    mocks.refreshFindUnique.mockResolvedValueOnce({
      id: "rt-1",
      organisationId: "org-1",
      userId: "user-1",
      familyId: "fam-1",
      tokenHash: storedHash,
      expiresAt: new Date(Date.now() + 60_000),
      revokedAt: new Date(),
      user: {
        id: "user-1",
        organisationId: "org-1",
        name: "Admin User",
        email: "admin@example.com",
        role: UserRole.ADMIN,
      },
    });
    const reuseRes = await request(app)
      .post("/api/v1/auth/refresh")
      .send({ refreshToken: raw });
    expect(reuseRes.status).toBe(401);
    expect(mocks.refreshUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organisationId: "org-1",
          familyId: "fam-1",
          revokedAt: null,
        }),
      })
    );
  });

  it("POST /api/v1/auth/logout requires auth and isolates revocation by tenant + user", async () => {
    const unauth = await request(app).post("/api/v1/auth/logout").send({});
    expect(unauth.status).toBe(401);

    const token = jwt.sign(
      { organisationId: "org-1", role: UserRole.RESIDENT },
      TEST_SECRET,
      { subject: "res-1", algorithm: "HS256", expiresIn: "15m" }
    );

    mocks.refreshFindFirst.mockResolvedValueOnce(null);
    const foreignTokenRes = await request(app)
      .post("/api/v1/auth/logout")
      .set("Authorization", `Bearer ${token}`)
      .send({ refreshToken: "rt_foreign_token_1234567890" });
    expect(foreignTokenRes.status).toBe(404);

    mocks.refreshFindFirst.mockResolvedValueOnce({ id: "rt-1", familyId: "fam-1" });
    mocks.refreshUpdateMany.mockResolvedValueOnce({ count: 2 });
    const okLogout = await request(app)
      .post("/api/v1/auth/logout")
      .set("Authorization", `Bearer ${token}`)
      .send({ refreshToken: "rt_own_token_value_1234567890" });
    expect(okLogout.status).toBe(200);
    expect(okLogout.body.revokedSessions).toBe(2);
  });

  it("GET /api/v1/auth/me returns 401 when unauthenticated and 200 with valid token", async () => {
    const unauthRes = await request(app).get("/api/v1/auth/me");
    expect(unauthRes.status).toBe(401);

    const token = jwt.sign(
      { organisationId: "org-1", role: UserRole.MANAGER },
      TEST_SECRET,
      { subject: "mgr-1", algorithm: "HS256", expiresIn: "15m" }
    );

    const authRes = await request(app)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${token}`);

    expect(authRes.status).toBe(200);
    expect(authRes.body.user).toEqual({
      userId: "mgr-1",
      organisationId: "org-1",
      role: UserRole.MANAGER,
    });
  });
});
