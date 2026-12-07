import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => {
  const tx = {
    $executeRaw: vi.fn(),
    user: {
      count: vi.fn(),
      findUnique: vi.fn(),
      findFirst: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
    },
    technicianProfile: { upsert: vi.fn() },
  };
  return {
    tx,
    findMany: vi.fn(),
    auditCreate: vi.fn(),
  };
});

vi.mock("../config/prisma", () => ({
  prisma: {
    user: { findMany: mocks.findMany },
    auditLog: { create: mocks.auditCreate },
    $transaction: (fn: (tx: unknown) => unknown) => fn(mocks.tx),
  },
}));

import app from "../app";

const SECRET = "user-admin-routes-unit-secret";

function bearer(role: UserRole, userId = "admin-1", organisationId = "org-1") {
  return `Bearer ${jwt.sign({ organisationId, role }, SECRET, {
    subject: userId,
    algorithm: "HS256",
  })}`;
}

const validBody = {
  name: "New Person",
  email: "New.Person@Example.com",
  password: "a-very-long-password",
  role: "ADMIN",
};

describe("Admin user management with a 3-admin limit", () => {
  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    vi.clearAllMocks();
    mocks.auditCreate.mockResolvedValue({ id: "audit-1" });
    mocks.tx.$executeRaw.mockResolvedValue(1);
    mocks.tx.user.findUnique.mockResolvedValue(null);
    mocks.tx.user.create.mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({
      id: "user-new",
      name: data.name,
      email: data.email,
      role: data.role,
      createdAt: new Date(),
    }));
  });

  it("allows only ADMIN to list, add or change users", async () => {
    expect((await request(app).get("/api/v1/admin/users")).status).toBe(401);
    for (const role of [UserRole.MANAGER, UserRole.TECHNICIAN, UserRole.RESIDENT]) {
      const auth = bearer(role);
      expect((await request(app).get("/api/v1/admin/users").set("Authorization", auth)).status).toBe(403);
      expect(
        (await request(app).post("/api/v1/admin/users").set("Authorization", auth).send(validBody)).status
      ).toBe(403);
      expect(
        (
          await request(app)
            .patch("/api/v1/admin/users/u-2/role")
            .set("Authorization", auth)
            .send({ role: "ADMIN" })
        ).status
      ).toBe(403);
    }
  });

  it("lists users with the admin count and limit", async () => {
    mocks.findMany.mockResolvedValue([
      { id: "a1", name: "A", email: "a@x.io", role: "ADMIN", createdAt: new Date() },
      { id: "t1", name: "T", email: "t@x.io", role: "TECHNICIAN", createdAt: new Date() },
    ]);
    const res = await request(app).get("/api/v1/admin/users").set("Authorization", bearer(UserRole.ADMIN));
    expect(res.status).toBe(200);
    expect(res.body.adminCount).toBe(1);
    expect(res.body.maxAdmins).toBe(3);
    expect(mocks.findMany.mock.calls[0][0].where).toEqual({ organisationId: "org-1" });
    expect(JSON.stringify(res.body)).not.toContain("passwordHash");
  });

  it("creates a new admin while fewer than 3 admins exist", async () => {
    mocks.tx.user.count.mockResolvedValue(2);
    const res = await request(app)
      .post("/api/v1/admin/users")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send(validBody);
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe("new.person@example.com");
    expect(mocks.tx.$executeRaw).toHaveBeenCalled();
    const data = mocks.tx.user.create.mock.calls[0][0].data;
    expect(data.organisationId).toBe("org-1");
    expect(data.passwordHash).not.toBe(validBody.password);
    expect(mocks.auditCreate).toHaveBeenCalled();
  });

  it("refuses a 4th admin with a clear ADMIN_LIMIT_REACHED error", async () => {
    mocks.tx.user.count.mockResolvedValue(3);
    const res = await request(app)
      .post("/api/v1/admin/users")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send(validBody);
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ADMIN_LIMIT_REACHED");
    expect(res.body.message).toContain("limit is 3");
    expect(mocks.tx.user.create).not.toHaveBeenCalled();
  });

  it("creates technicians with a technician profile and ignores the admin limit for non-admins", async () => {
    mocks.tx.user.count.mockResolvedValue(3);
    const res = await request(app)
      .post("/api/v1/admin/users")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send({ ...validBody, role: "TECHNICIAN" });
    expect(res.status).toBe(201);
    expect(mocks.tx.user.count).not.toHaveBeenCalled();
    expect(mocks.tx.technicianProfile.upsert).toHaveBeenCalled();
  });

  it("rejects duplicate emails, short passwords and unknown roles", async () => {
    mocks.tx.user.count.mockResolvedValue(0);
    mocks.tx.user.findUnique.mockResolvedValue({ id: "existing" });
    const dup = await request(app)
      .post("/api/v1/admin/users")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send(validBody);
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("EMAIL_IN_USE");

    const short = await request(app)
      .post("/api/v1/admin/users")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send({ ...validBody, password: "short" });
    expect(short.status).toBe(400);

    const badRole = await request(app)
      .post("/api/v1/admin/users")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send({ ...validBody, role: "SUPERADMIN" });
    expect(badRole.status).toBe(400);
  });

  it("enforces the limit when promoting someone to admin", async () => {
    mocks.tx.user.findFirst.mockResolvedValue({
      id: "u-2",
      name: "M",
      email: "m@x.io",
      role: "MANAGER",
      createdAt: new Date(),
    });
    mocks.tx.user.count.mockResolvedValue(3);
    const res = await request(app)
      .patch("/api/v1/admin/users/u-2/role")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send({ role: "ADMIN" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ADMIN_LIMIT_REACHED");
    expect(mocks.tx.user.update).not.toHaveBeenCalled();
  });

  it("lets an admin demote another admin to free a seat, but not themselves", async () => {
    mocks.tx.user.findFirst.mockResolvedValue({
      id: "u-2",
      name: "Other Admin",
      email: "o@x.io",
      role: "ADMIN",
      createdAt: new Date(),
    });
    mocks.tx.user.update.mockResolvedValue({
      id: "u-2",
      name: "Other Admin",
      email: "o@x.io",
      role: "MANAGER",
      createdAt: new Date(),
    });
    const res = await request(app)
      .patch("/api/v1/admin/users/u-2/role")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send({ role: "MANAGER" });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe("MANAGER");

    const self = await request(app)
      .patch("/api/v1/admin/users/admin-1/role")
      .set("Authorization", bearer(UserRole.ADMIN))
      .send({ role: "MANAGER" });
    expect(self.status).toBe(400);
    expect(self.body.code).toBe("CANNOT_CHANGE_OWN_ROLE");
  });
});
