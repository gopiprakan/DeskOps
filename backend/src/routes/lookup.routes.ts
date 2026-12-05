import { Router, Request, Response } from "express";
import { Prisma, UserRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";

const router = Router();

const propertiesQuerySchema = z.object({
  search: z.string().trim().max(200).optional(),
});

const unitsQuerySchema = z.object({
  propertyId: z.string().trim().min(1).max(200).optional(),
  search: z.string().trim().max(200).optional(),
});

const techniciansQuerySchema = z.object({
  propertyId: z.string().trim().min(1).max(200).optional(),
  requiredSkillId: z.string().trim().min(1).max(200).optional(),
  eligibleForTicketId: z.string().trim().min(1).max(200).optional(),
  availableOnly: z.enum(["true", "false"]).optional(),
  search: z.string().trim().max(200).optional(),
});

router.get(
  "/properties",
  authenticate,
  requireRole(
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TECHNICIAN,
    UserRole.RESIDENT
  ),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = propertiesQuerySchema.safeParse({
      search: req.query.search,
    });

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid property query parameters" });
      return;
    }

    const search = parsed.data.search;
    try {
      const properties = await prisma.property.findMany({
        where: {
          organisationId: auth.organisationId,
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { address: { contains: search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        orderBy: [{ name: "asc" }, { id: "asc" }],
        take: 100,
        select: {
          id: true,
          name: true,
          address: true,
        },
      });

      res.status(200).json({
        message: "Properties retrieved successfully",
        count: properties.length,
        properties,
      });
    } catch (error) {
      console.error("Property lookup error:", error);
      res.status(500).json({ message: "Property lookup failed" });
    }
  }
);

router.get(
  "/units",
  authenticate,
  requireRole(
    UserRole.ADMIN,
    UserRole.MANAGER,
    UserRole.TECHNICIAN,
    UserRole.RESIDENT
  ),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = unitsQuerySchema.safeParse({
      propertyId: req.query.propertyId,
      search: req.query.search,
    });

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid unit query parameters" });
      return;
    }

    const { propertyId, search } = parsed.data;
    try {
      if (propertyId) {
        const property = await prisma.property.findFirst({
          where: { id: propertyId, organisationId: auth.organisationId },
          select: { id: true },
        });
        if (!property) {
          res.status(404).json({ message: "Property not found" });
          return;
        }
      }

      const units = await prisma.unit.findMany({
        where: {
          organisationId: auth.organisationId,
          ...(propertyId ? { propertyId } : {}),
          ...(search
            ? { unitNumber: { contains: search, mode: "insensitive" } }
            : {}),
        },
        orderBy: [{ unitNumber: "asc" }, { id: "asc" }],
        take: 200,
        select: {
          id: true,
          propertyId: true,
          unitNumber: true,
          property: {
            select: { id: true, name: true },
          },
        },
      });

      res.status(200).json({
        message: "Units retrieved successfully",
        count: units.length,
        units,
      });
    } catch (error) {
      console.error("Unit lookup error:", error);
      res.status(500).json({ message: "Unit lookup failed" });
    }
  }
);

router.get(
  "/technicians",
  authenticate,
  requireRole(UserRole.ADMIN, UserRole.MANAGER),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = techniciansQuerySchema.safeParse({
      propertyId: req.query.propertyId,
      requiredSkillId: req.query.requiredSkillId,
      eligibleForTicketId: req.query.eligibleForTicketId,
      availableOnly: req.query.availableOnly,
      search: req.query.search,
    });

    if (!parsed.success) {
      res.status(400).json({ message: "Invalid technician query parameters" });
      return;
    }

    let { propertyId, requiredSkillId } = parsed.data;
    const { eligibleForTicketId, availableOnly, search } = parsed.data;
    let requireEligibleMatch = availableOnly === "true";

    try {
      if (eligibleForTicketId) {
        const ticket = await prisma.ticket.findFirst({
          where: {
            id: eligibleForTicketId,
            organisationId: auth.organisationId,
          },
          select: {
            id: true,
            propertyId: true,
            requiredSkillId: true,
          },
        });

        if (!ticket) {
          res.status(404).json({ message: "Ticket not found" });
          return;
        }

        propertyId = ticket.propertyId;
        requiredSkillId = ticket.requiredSkillId ?? undefined;
        requireEligibleMatch = true;
      } else {
        if (propertyId) {
          const prop = await prisma.property.findFirst({
            where: { id: propertyId, organisationId: auth.organisationId },
            select: { id: true },
          });
          if (!prop) {
            res.status(404).json({ message: "Property not found" });
            return;
          }
        }

        if (requiredSkillId) {
          const skill = await prisma.skill.findFirst({
            where: { id: requiredSkillId, organisationId: auth.organisationId },
            select: { id: true },
          });
          if (!skill) {
            res.status(404).json({ message: "Skill not found" });
            return;
          }
        }
      }

      const where: Prisma.TechnicianProfileWhereInput = {
        organisationId: auth.organisationId,
        user: {
          role: UserRole.TECHNICIAN,
          ...(search
            ? {
                OR: [
                  { name: { contains: search, mode: "insensitive" } },
                  { email: { contains: search, mode: "insensitive" } },
                ],
              }
            : {}),
        },
        ...(requireEligibleMatch ? { availability: true } : {}),
        ...(propertyId
          ? {
              propertyCoverages: {
                some: {
                  organisationId: auth.organisationId,
                  propertyId,
                },
              },
            }
          : {}),
        ...(requiredSkillId
          ? {
              skills: {
                some: {
                  organisationId: auth.organisationId,
                  skillId: requiredSkillId,
                },
              },
            }
          : {}),
      };

      const profiles = await prisma.technicianProfile.findMany({
        where,
        orderBy: [{ user: { name: "asc" } }, { id: "asc" }],
        take: 100,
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

      const technicians = profiles.map((p) => ({
        id: p.id,
        userId: p.userId,
        availability: p.availability,
        user: p.user,
        skills: p.skills,
        propertyCoverages: p.propertyCoverages,
        eligible:
          p.availability &&
          (!propertyId ||
            p.propertyCoverages.some((c) => c.propertyId === propertyId)) &&
          (!requiredSkillId ||
            p.skills.some((s) => s.skillId === requiredSkillId)),
      }));

      res.status(200).json({
        message: "Technicians retrieved successfully",
        count: technicians.length,
        technicians,
      });
    } catch (error) {
      console.error("Technician lookup error:", error);
      res.status(500).json({ message: "Technician lookup failed" });
    }
  }
);

export default router;
