import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import { UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  skillFindFirst: vi.fn(),
  skillFindMany: vi.fn(),
  skillCreate: vi.fn(),
  techProfileFindFirst: vi.fn(),
  techSkillFindFirst: vi.fn(),
  techSkillCreate: vi.fn(),
  techSkillDeleteMany: vi.fn(),
  propertyFindFirst: vi.fn(),
  coverageFindFirst: vi.fn(),
  coverageCreate: vi.fn(),
  coverageDeleteMany: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    skill: {
      findFirst: mocks.skillFindFirst,
      findMany: mocks.skillFindMany,
      create: mocks.skillCreate,
    },
    technicianProfile: {
      findFirst: mocks.techProfileFindFirst,
    },
    technicianSkill: {
      findFirst: mocks.techSkillFindFirst,
      create: mocks.techSkillCreate,
      deleteMany: mocks.techSkillDeleteMany,
    },
    property: {
      findFirst: mocks.propertyFindFirst,
    },
    technicianPropertyCoverage: {
      findFirst: mocks.coverageFindFirst,
      create: mocks.coverageCreate,
      deleteMany: mocks.coverageDeleteMany,
    },
  },
}));

import app from "../app";

const TEST_SECRET = "tech-routes-real-jwt-test-secret-32-chars";

function tokenFor(userId: string, organisationId: string, role: UserRole) {
  return jwt.sign({ organisationId, role }, TEST_SECRET, {
    subject: userId,
    algorithm: "HS256",
    expiresIn: "15m",
  });
}

describe("Protected Skills & Technician Coverage Routes", () => {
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
  });

  describe("Skills API (/api/v1/skills)", () => {
    it("returns 401 unauthenticated and 403 for TECHNICIAN or RESIDENT on POST /skills", async () => {
      const unauth = await request(app)
        .post("/api/v1/skills")
        .send({ name: "HVAC" });
      expect(unauth.status).toBe(401);

      const techRes = await request(app)
        .post("/api/v1/skills")
        .set("Authorization", `Bearer ${tokenFor("tech-1", "org-1", UserRole.TECHNICIAN)}`)
        .send({ name: "HVAC" });
      expect(techRes.status).toBe(403);

      const resRes = await request(app)
        .post("/api/v1/skills")
        .set("Authorization", `Bearer ${tokenFor("res-1", "org-1", UserRole.RESIDENT)}`)
        .send({ name: "HVAC" });
      expect(resRes.status).toBe(403);
    });

    it("allows ADMIN and MANAGER to create skills (201) and rejects duplicates (409)", async () => {
      mocks.skillFindFirst.mockResolvedValueOnce(null);
      mocks.skillCreate.mockResolvedValueOnce({
        id: "skill-1",
        organisationId: "org-1",
        name: "HVAC",
      });

      const createRes = await request(app)
        .post("/api/v1/skills")
        .set("Authorization", `Bearer ${tokenFor("mgr-1", "org-1", UserRole.MANAGER)}`)
        .send({ name: " HVAC " });

      expect(createRes.status).toBe(201);
      expect(createRes.body.skill.name).toBe("HVAC");

      mocks.skillFindFirst.mockResolvedValueOnce({ id: "skill-1", name: "HVAC" });
      const dupRes = await request(app)
        .post("/api/v1/skills")
        .set("Authorization", `Bearer ${tokenFor("admin-1", "org-1", UserRole.ADMIN)}`)
        .send({ name: "HVAC" });
      expect(dupRes.status).toBe(409);
    });

    it("allows TECHNICIAN to list org skills (200) and denies RESIDENT (403)", async () => {
      const resDenied = await request(app)
        .get("/api/v1/skills")
        .set("Authorization", `Bearer ${tokenFor("res-1", "org-1", UserRole.RESIDENT)}`);
      expect(resDenied.status).toBe(403);

      mocks.skillFindMany.mockResolvedValue([{ id: "s-1", name: "Plumbing" }]);
      const techOk = await request(app)
        .get("/api/v1/skills")
        .set("Authorization", `Bearer ${tokenFor("tech-1", "org-1", UserRole.TECHNICIAN)}`);
      expect(techOk.status).toBe(200);
      expect(techOk.body.count).toBe(1);
    });
  });

  describe("Technician Skills & Coverage APIs", () => {
    it("denies RESIDENT and other TECHNICIAN from reading technician profile (403)", async () => {
      const resDenied = await request(app)
        .get("/api/v1/technicians/tech-1")
        .set("Authorization", `Bearer ${tokenFor("res-1", "org-1", UserRole.RESIDENT)}`);
      expect(resDenied.status).toBe(403);

      const otherTechDenied = await request(app)
        .get("/api/v1/technicians/tech-2")
        .set("Authorization", `Bearer ${tokenFor("tech-1", "org-1", UserRole.TECHNICIAN)}`);
      expect(otherTechDenied.status).toBe(403);
    });

    it("allows TECHNICIAN to read own profile (200) and returns 404 cross-org for ADMIN", async () => {
      mocks.techProfileFindFirst.mockResolvedValueOnce({
        id: "prof-1",
        userId: "tech-1",
        skills: [],
        propertyCoverages: [],
      });

      const ownOk = await request(app)
        .get("/api/v1/technicians/tech-1")
        .set("Authorization", `Bearer ${tokenFor("tech-1", "org-1", UserRole.TECHNICIAN)}`);
      expect(ownOk.status).toBe(200);

      mocks.techProfileFindFirst.mockResolvedValueOnce(null);
      const crossOrg = await request(app)
        .get("/api/v1/technicians/tech-other")
        .set("Authorization", `Bearer ${tokenFor("admin-1", "org-1", UserRole.ADMIN)}`);
      expect(crossOrg.status).toBe(404);
    });

    it("enforces role permissions and cross-org 404 on skill & property coverage management", async () => {
      const techDenied = await request(app)
        .post("/api/v1/technicians/tech-1/coverage")
        .set("Authorization", `Bearer ${tokenFor("tech-1", "org-1", UserRole.TECHNICIAN)}`)
        .send({ propertyId: "prop-1" });
      expect(techDenied.status).toBe(403);

      mocks.techProfileFindFirst.mockResolvedValueOnce({ id: "prof-1", userId: "tech-1" });
      mocks.propertyFindFirst.mockResolvedValueOnce(null);
      const crossProp = await request(app)
        .post("/api/v1/technicians/tech-1/coverage")
        .set("Authorization", `Bearer ${tokenFor("admin-1", "org-1", UserRole.ADMIN)}`)
        .send({ propertyId: "prop-other-org" });
      expect(crossProp.status).toBe(404);

      mocks.techProfileFindFirst.mockResolvedValueOnce({ id: "prof-1", userId: "tech-1" });
      mocks.skillFindFirst.mockResolvedValueOnce(null);
      const crossSkill = await request(app)
        .post("/api/v1/technicians/tech-1/skills")
        .set("Authorization", `Bearer ${tokenFor("manager-1", "org-1", UserRole.MANAGER)}`)
        .send({ skillId: "skill-other-org" });
      expect(crossSkill.status).toBe(404);

      mocks.techProfileFindFirst.mockResolvedValueOnce({ id: "prof-1", userId: "tech-1" });
      mocks.coverageDeleteMany.mockResolvedValueOnce({ count: 1 });
      const delCov = await request(app)
        .delete("/api/v1/technicians/tech-1/coverage/prop-1")
        .set("Authorization", `Bearer ${tokenFor("admin-1", "org-1", UserRole.ADMIN)}`);
      expect(delCov.status).toBe(200);
    });
  });
});
