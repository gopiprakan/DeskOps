import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  findUnique: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    user: {
      findUnique: mocks.findUnique,
    },
  },
}));

import app from "../app";

const TEST_SECRET = "auth-routes-test-secret-at-least-32-chars";

describe("Auth routes", () => {
  const originalSecret = process.env.JWT_ACCESS_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.JWT_ACCESS_SECRET = TEST_SECRET;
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
