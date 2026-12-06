import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import express, { Request, Response } from "express";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";
import { authenticate, requireRole } from "./auth.middleware";

const TEST_SECRET = "test-jwt-secret-must-be-at-least-32-chars-long";

function buildTestApp() {
  const app = express();
  app.use(express.json());

  app.get("/protected", authenticate, (_req: Request, res: Response) => {
    res.status(200).json({ auth: res.locals.auth });
  });

  app.get(
    "/admin-only",
    authenticate,
    requireRole(UserRole.ADMIN),
    (_req: Request, res: Response) => {
      res.status(200).json({ ok: true, auth: res.locals.auth });
    }
  );

  app.get(
    "/staff-only",
    authenticate,
    requireRole(UserRole.ADMIN, UserRole.MANAGER),
    (_req: Request, res: Response) => {
      res.status(200).json({ ok: true, auth: res.locals.auth });
    }
  );

  app.get(
    "/role-without-auth",
    requireRole(UserRole.ADMIN),
    (_req: Request, res: Response) => {
      res.status(200).json({ ok: true });
    }
  );

  return app;
}

describe("Real JWT authenticate & requireRole middleware", () => {
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  const app = buildTestApp();

  beforeEach(() => {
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

  it("returns 500 when JWT_ACCESS_SECRET is missing", async () => {
    delete process.env.JWT_ACCESS_SECRET;

    const res = await request(app).get("/protected");

    expect(res.status).toBe(500);
    expect(res.body.message).toBe("Authentication configuration is missing");
  });

  it("returns 401 when Authorization header is missing", async () => {
    const res = await request(app).get("/protected");

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Authentication token is required");
  });

  it("returns 401 when Authorization header is not Bearer", async () => {
    const res = await request(app)
      .get("/protected")
      .set("Authorization", "Basic dXNlcjpwYXNz");

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Authentication token is required");
  });

  it("returns 401 for a token signed with the wrong secret", async () => {
    const token = jwt.sign(
      { organisationId: "org-1", role: UserRole.ADMIN },
      "wrong-secret-key",
      { subject: "user-1", algorithm: "HS256", expiresIn: "15m" }
    );

    const res = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Invalid or expired authentication token");
  });

  it("returns 401 for an expired JWT", async () => {
    const token = jwt.sign(
      { organisationId: "org-1", role: UserRole.ADMIN },
      TEST_SECRET,
      { subject: "user-1", algorithm: "HS256", expiresIn: "-10s" }
    );

    const res = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Invalid or expired authentication token");
  });

  it("returns 401 when required claims (organisationId or role or sub) are missing", async () => {
    const missingOrg = jwt.sign({ role: UserRole.ADMIN }, TEST_SECRET, {
      subject: "user-1",
      algorithm: "HS256",
      expiresIn: "15m",
    });

    const missingSub = jwt.sign(
      { organisationId: "org-1", role: UserRole.ADMIN },
      TEST_SECRET,
      { algorithm: "HS256", expiresIn: "15m" }
    );

    const res1 = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${missingOrg}`);
    const res2 = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${missingSub}`);

    expect(res1.status).toBe(401);
    expect(res1.body.message).toBe("Invalid authentication token");
    expect(res2.status).toBe(401);
    expect(res2.body.message).toBe("Invalid authentication token");
  });

  it("populates res.locals.auth for a valid HS256 JWT", async () => {
    const token = jwt.sign(
      { organisationId: "org-123", role: UserRole.TECHNICIAN },
      TEST_SECRET,
      { subject: "tech-42", algorithm: "HS256", expiresIn: "15m" }
    );

    const res = await request(app)
      .get("/protected")
      .set("Authorization", `Bearer ${token}`);

    expect(res.status).toBe(200);
    expect(res.body.auth).toEqual({
      userId: "tech-42",
      organisationId: "org-123",
      role: UserRole.TECHNICIAN,
    });
  });

  it("requireRole returns 401 if res.locals.auth is absent", async () => {
    const res = await request(app).get("/role-without-auth");

    expect(res.status).toBe(401);
    expect(res.body.message).toBe("Authentication token is required");
  });

  it("requireRole returns 403 when authenticated user lacks permitted role", async () => {
    const residentToken = jwt.sign(
      { organisationId: "org-1", role: UserRole.RESIDENT },
      TEST_SECRET,
      { subject: "res-1", algorithm: "HS256", expiresIn: "15m" }
    );

    const res = await request(app)
      .get("/staff-only")
      .set("Authorization", `Bearer ${residentToken}`);

    expect(res.status).toBe(403);
    expect(res.body.message).toBe("Insufficient permissions for this resource");
  });

  it("requireRole allows access when authenticated user has a permitted role", async () => {
    const managerToken = jwt.sign(
      { organisationId: "org-1", role: UserRole.MANAGER },
      TEST_SECRET,
      { subject: "mgr-1", algorithm: "HS256", expiresIn: "15m" }
    );

    const res = await request(app)
      .get("/staff-only")
      .set("Authorization", `Bearer ${managerToken}`);

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.auth.role).toBe(UserRole.MANAGER);
  });
});
