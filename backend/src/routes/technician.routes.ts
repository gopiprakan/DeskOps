import { Router, Request, Response } from "express";
import { Prisma, UserRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";
import { idempotencyMiddleware } from "../middleware/idempotency.middleware";
import { getRequestId } from "../middleware/request-id.middleware";
import { recordAuditLog } from "../services/audit.service";

const router = Router();

const createSkillSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

const assignSkillSchema = z.object({
  skillId: z.string().trim().min(1).max(200),
});

const assignCoverageSchema = z.object({
  propertyId: z.string().trim().min(1).max(200),
});

async function findOrgTechnicianProfile(organisationId: string, userId: string) {
  return prisma.technicianProfile.findFirst({
    where: {
      organisationId,
      userId,
      user: {
        role: UserRole.TECHNICIAN,
      },
    },
    include: {
      user: {
        select: { id: true, name: true, email: true, role: true },
      },
    },
  });
}

function isUniqueConstraintError(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

router.post(
  "/skills",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  idempotencyMiddleware,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const parsed = createSkillSchema.safeParse(req.body ?? {});

      if (!parsed.success) {
        res.status(400).json({ message: "Skill name is required" });
        return;
      }

      const trimmedName = parsed.data.name;
      const existing = await prisma.skill.findFirst({
        where: {
          organisationId: auth.organisationId,
          name: trimmedName,
        },
      });

      if (existing) {
        res.status(409).json({ message: "Skill already exists in this organisation" });
        return;
      }

      const skill = await prisma.skill.create({
        data: {
          organisationId: auth.organisationId,
          name: trimmedName,
        },
      });

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "SKILL_CREATED",
        entityType: "Skill",
        entityId: skill.id,
        requestId: getRequestId(req, res),
        metadata: { name: skill.name },
      });

      res.status(201).json({
        message: "Skill created successfully",
        skill,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({ message: "Skill already exists in this organisation" });
        return;
      }
      console.error("Skill creation error:", error);
      res.status(500).json({ message: "Skill creation failed" });
    }
  }
);

router.get(
  "/skills",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER, UserRole.TECHNICIAN),
  async (_req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const skills = await prisma.skill.findMany({
        where: { organisationId: auth.organisationId },
        orderBy: { name: "asc" },
      });

      res.status(200).json({
        message: "Skills retrieved successfully",
        count: skills.length,
        skills,
      });
    } catch (error) {
      console.error("Skill listing error:", error);
      res.status(500).json({ message: "Skill listing failed" });
    }
  }
);

router.get(
  "/technicians/:userId",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER, UserRole.TECHNICIAN),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const userId = req.params.userId;

      if (typeof userId !== "string" || !userId.trim()) {
        res.status(400).json({ message: "Invalid technician user ID" });
        return;
      }

      if (auth.role === UserRole.TECHNICIAN && userId !== auth.userId) {
        res.status(403).json({
          message: "Technicians can only view their own profile",
        });
        return;
      }

      const profile = await prisma.technicianProfile.findFirst({
        where: {
          organisationId: auth.organisationId,
          userId,
          user: { role: UserRole.TECHNICIAN },
        },
        include: {
          user: {
            select: { id: true, name: true, email: true, role: true },
          },
          skills: {
            include: {
              skill: { select: { id: true, name: true } },
            },
          },
          propertyCoverages: {
            include: {
              property: { select: { id: true, name: true, address: true } },
            },
          },
        },
      });

      if (!profile) {
        res.status(404).json({ message: "Technician profile not found" });
        return;
      }

      res.status(200).json({
        message: "Technician profile retrieved successfully",
        technician: profile,
      });
    } catch (error) {
      console.error("Technician profile retrieval error:", error);
      res.status(500).json({ message: "Technician profile retrieval failed" });
    }
  }
);

router.post(
  "/technicians/:userId/skills",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  idempotencyMiddleware,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const userId = req.params.userId;

      if (typeof userId !== "string" || !userId.trim()) {
        res.status(400).json({ message: "Invalid technician user ID" });
        return;
      }

      const parsed = assignSkillSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ message: "Skill ID is required" });
        return;
      }
      const { skillId } = parsed.data;

      const profile = await findOrgTechnicianProfile(auth.organisationId, userId);
      if (!profile) {
        res.status(404).json({ message: "Technician profile not found" });
        return;
      }

      const skill = await prisma.skill.findFirst({
        where: {
          id: skillId.trim(),
          organisationId: auth.organisationId,
        },
      });
      if (!skill) {
        res.status(404).json({ message: "Skill not found" });
        return;
      }

      const existing = await prisma.technicianSkill.findFirst({
        where: {
          organisationId: auth.organisationId,
          technicianProfileId: profile.id,
          skillId: skill.id,
        },
      });
      if (existing) {
        res.status(409).json({ message: "Technician already has this skill" });
        return;
      }

      const technicianSkill = await prisma.technicianSkill.create({
        data: {
          organisationId: auth.organisationId,
          technicianProfileId: profile.id,
          skillId: skill.id,
        },
      });

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "TECHNICIAN_SKILL_ADDED",
        entityType: "TechnicianSkill",
        entityId: technicianSkill.id,
        requestId: getRequestId(req, res),
        metadata: { technicianUserId: userId, skillId: skill.id },
      });

      res.status(201).json({
        message: "Technician skill added successfully",
        technicianSkill,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({ message: "Technician already has this skill" });
        return;
      }
      console.error("Technician skill assignment error:", error);
      res.status(500).json({ message: "Technician skill assignment failed" });
    }
  }
);

router.delete(
  "/technicians/:userId/skills/:skillId",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const { userId, skillId } = req.params;

      if (typeof userId !== "string" || !userId.trim()) {
        res.status(400).json({ message: "Invalid technician user ID" });
        return;
      }

      if (typeof skillId !== "string" || !skillId.trim()) {
        res.status(400).json({ message: "Invalid skill ID" });
        return;
      }

      const profile = await findOrgTechnicianProfile(auth.organisationId, userId);
      if (!profile) {
        res.status(404).json({ message: "Technician profile not found" });
        return;
      }

      const deleted = await prisma.technicianSkill.deleteMany({
        where: {
          organisationId: auth.organisationId,
          technicianProfileId: profile.id,
          skillId,
        },
      });

      if (deleted.count === 0) {
        res.status(404).json({ message: "Technician skill not found" });
        return;
      }

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "TECHNICIAN_SKILL_REMOVED",
        entityType: "TechnicianSkill",
        entityId: `${userId}:${skillId}`,
        requestId: getRequestId(req, res),
        metadata: { technicianUserId: userId, skillId },
      });

      res.status(200).json({ message: "Technician skill removed successfully" });
    } catch (error) {
      console.error("Technician skill removal error:", error);
      res.status(500).json({ message: "Technician skill removal failed" });
    }
  }
);

router.post(
  "/technicians/:userId/coverage",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  idempotencyMiddleware,
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const userId = req.params.userId;

      if (typeof userId !== "string" || !userId.trim()) {
        res.status(400).json({ message: "Invalid technician user ID" });
        return;
      }

      const parsed = assignCoverageSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ message: "Property ID is required" });
        return;
      }
      const { propertyId } = parsed.data;

      const profile = await findOrgTechnicianProfile(auth.organisationId, userId);
      if (!profile) {
        res.status(404).json({ message: "Technician profile not found" });
        return;
      }

      const property = await prisma.property.findFirst({
        where: {
          id: propertyId.trim(),
          organisationId: auth.organisationId,
        },
      });
      if (!property) {
        res.status(404).json({ message: "Property not found" });
        return;
      }

      const existing = await prisma.technicianPropertyCoverage.findFirst({
        where: {
          organisationId: auth.organisationId,
          technicianProfileId: profile.id,
          propertyId: property.id,
        },
      });
      if (existing) {
        res.status(409).json({
          message: "Technician already covers this property",
        });
        return;
      }

      const coverage = await prisma.technicianPropertyCoverage.create({
        data: {
          organisationId: auth.organisationId,
          technicianProfileId: profile.id,
          propertyId: property.id,
        },
      });

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "TECHNICIAN_COVERAGE_ADDED",
        entityType: "TechnicianPropertyCoverage",
        entityId: coverage.id,
        requestId: getRequestId(req, res),
        metadata: { technicianUserId: userId, propertyId: property.id },
      });

      res.status(201).json({
        message: "Technician property coverage added successfully",
        coverage,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        res.status(409).json({
          message: "Technician already covers this property",
        });
        return;
      }
      console.error("Technician coverage assignment error:", error);
      res.status(500).json({ message: "Technician coverage assignment failed" });
    }
  }
);

router.delete(
  "/technicians/:userId/coverage/:propertyId",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  async (req: Request, res: Response) => {
    try {
      const auth = res.locals.auth as AuthUser;
      const { userId, propertyId } = req.params;

      if (typeof userId !== "string" || !userId.trim()) {
        res.status(400).json({ message: "Invalid technician user ID" });
        return;
      }

      if (typeof propertyId !== "string" || !propertyId.trim()) {
        res.status(400).json({ message: "Invalid property ID" });
        return;
      }

      const profile = await findOrgTechnicianProfile(auth.organisationId, userId);
      if (!profile) {
        res.status(404).json({ message: "Technician profile not found" });
        return;
      }

      const deleted = await prisma.technicianPropertyCoverage.deleteMany({
        where: {
          organisationId: auth.organisationId,
          technicianProfileId: profile.id,
          propertyId,
        },
      });

      if (deleted.count === 0) {
        res.status(404).json({ message: "Technician property coverage not found" });
        return;
      }

      await recordAuditLog({
        organisationId: auth.organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "TECHNICIAN_COVERAGE_REMOVED",
        entityType: "TechnicianPropertyCoverage",
        entityId: `${userId}:${propertyId}`,
        requestId: getRequestId(req, res),
        metadata: { technicianUserId: userId, propertyId },
      });

      res.status(200).json({
        message: "Technician property coverage removed successfully",
      });
    } catch (error) {
      console.error("Technician coverage removal error:", error);
      res.status(500).json({ message: "Technician coverage removal failed" });
    }
  }
);

export default router;
