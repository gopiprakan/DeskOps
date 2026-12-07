import { Router, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { Prisma, UserRole } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { AuthUser, authenticate, requireRole } from "../middleware/auth.middleware";
import { getRequestId } from "../middleware/request-id.middleware";
import { recordAuditLog } from "../services/audit.service";

/**
 * Hard limit on how many ADMIN accounts one organisation may have at the
 * same time. Enforced on the server for every path that can create an admin
 * (adding a user, or changing a user's role).
 */
export const MAX_ADMINS_PER_ORGANISATION = 3;

export const ADMIN_LIMIT_REACHED = "ADMIN_LIMIT_REACHED";

const router = Router();

const USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
} satisfies Prisma.UserSelect;

const roleSchema = z.enum([
  UserRole.ADMIN,
  UserRole.MANAGER,
  UserRole.TECHNICIAN,
  UserRole.RESIDENT,
]);

const createUserSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z
    .string()
    .trim()
    .toLowerCase()
    .max(254)
    .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Please enter a valid email address"),
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .refine((p) => Buffer.byteLength(p, "utf8") <= 72, "Password must not exceed 72 bytes"),
  role: roleSchema,
});

const changeRoleSchema = z.object({ role: roleSchema });

class AdminLimitError extends Error {
  constructor(public readonly currentAdmins: number) {
    super("Admin limit reached");
  }
}

class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string
  ) {
    super(message);
  }
}

function adminLimitResponse(res: Response, currentAdmins: number) {
  res.status(409).json({
    code: ADMIN_LIMIT_REACHED,
    message: `This organisation already has ${currentAdmins} admins. The limit is ${MAX_ADMINS_PER_ORGANISATION}. Change an existing admin to another role before adding a new one.`,
    details: { currentAdmins, maxAdmins: MAX_ADMINS_PER_ORGANISATION },
  });
}

/**
 * Serialises every admin-count check within one organisation, so two admins
 * clicking "Add" at the same moment cannot both squeeze past the limit.
 * The lock is released automatically when the transaction ends.
 */
async function lockAdminSeats(tx: Prisma.TransactionClient, organisationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"deskops-admin-seats:" + organisationId}))`;
}

async function assertAdminSeatAvailable(tx: Prisma.TransactionClient, organisationId: string) {
  const currentAdmins = await tx.user.count({
    where: { organisationId, role: UserRole.ADMIN },
  });
  if (currentAdmins >= MAX_ADMINS_PER_ORGANISATION) {
    throw new AdminLimitError(currentAdmins);
  }
}

async function ensureTechnicianProfile(
  tx: Prisma.TransactionClient,
  organisationId: string,
  userId: string
) {
  await tx.technicianProfile.upsert({
    where: { organisationId_userId: { organisationId, userId } },
    update: {},
    create: { organisationId, userId, availability: true },
  });
}

router.get(
  "/admin/users",
  authenticate,
  requireRole(UserRole.ADMIN),
  async (_req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    try {
      const users = await prisma.user.findMany({
        where: { organisationId: auth.organisationId },
        select: USER_SELECT,
        orderBy: [{ role: "asc" }, { name: "asc" }],
      });
      const adminCount = users.filter((u) => u.role === UserRole.ADMIN).length;
      res.status(200).json({
        message: "Users retrieved successfully",
        count: users.length,
        adminCount,
        maxAdmins: MAX_ADMINS_PER_ORGANISATION,
        users,
      });
    } catch (error) {
      console.error("User list error:", error);
      res.status(500).json({ message: "Could not load users" });
    }
  }
);

router.post(
  "/admin/users",
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = createUserSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        code: "VALIDATION_ERROR",
        message: parsed.error.issues[0]?.message ?? "Invalid user details",
      });
      return;
    }

    const { name, email, password, role } = parsed.data;
    const organisationId = auth.organisationId;

    try {
      const passwordHash = await bcrypt.hash(password, 12);

      const user = await prisma.$transaction(async (tx) => {
        if (role === UserRole.ADMIN) {
          await lockAdminSeats(tx, organisationId);
          await assertAdminSeatAvailable(tx, organisationId);
        }

        const existing = await tx.user.findUnique({
          where: { organisationId_email: { organisationId, email } },
          select: { id: true },
        });
        if (existing) {
          throw new HttpError(409, "EMAIL_IN_USE", "A user with this email already exists.");
        }

        const created = await tx.user.create({
          data: { organisationId, name, email, passwordHash, role },
          select: USER_SELECT,
        });

        if (role === UserRole.TECHNICIAN) {
          await ensureTechnicianProfile(tx, organisationId, created.id);
        }
        return created;
      });

      await recordAuditLog({
        organisationId,
        actorId: auth.userId,
        actorRole: auth.role,
        action: "ADMIN_USER_CREATED",
        entityType: "User",
        entityId: user.id,
        requestId: getRequestId(req, res),
        metadata: { email: user.email, role: user.role },
      });

      res.status(201).json({ message: "User created successfully", user });
    } catch (error) {
      if (error instanceof AdminLimitError) {
        adminLimitResponse(res, error.currentAdmins);
        return;
      }
      if (error instanceof HttpError) {
        res.status(error.status).json({ code: error.code, message: error.message });
        return;
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        res.status(409).json({ code: "EMAIL_IN_USE", message: "A user with this email already exists." });
        return;
      }
      console.error("User creation error:", error);
      res.status(500).json({ message: "User creation failed" });
    }
  }
);

router.patch(
  "/admin/users/:userId/role",
  authenticate,
  requireRole(UserRole.ADMIN),
  async (req: Request, res: Response) => {
    const auth = res.locals.auth as AuthUser;
    const parsed = changeRoleSchema.safeParse(req.body ?? {});
    const userId = typeof req.params.userId === "string" ? req.params.userId.trim() : "";
    if (!parsed.success || !userId) {
      res.status(400).json({ code: "VALIDATION_ERROR", message: "Please choose a valid role" });
      return;
    }

    if (userId === auth.userId) {
      res.status(400).json({
        code: "CANNOT_CHANGE_OWN_ROLE",
        message: "You cannot change your own role. Ask another admin to do it.",
      });
      return;
    }

    const { role } = parsed.data;
    const organisationId = auth.organisationId;

    try {
      const outcome = await prisma.$transaction(async (tx) => {
        if (role === UserRole.ADMIN) {
          await lockAdminSeats(tx, organisationId);
        }

        const target = await tx.user.findFirst({
          where: { id: userId, organisationId },
          select: USER_SELECT,
        });
        if (!target) {
          throw new HttpError(404, "NOT_FOUND", "User not found");
        }
        if (target.role === role) {
          return { user: target, previousRole: target.role };
        }

        if (role === UserRole.ADMIN) {
          await assertAdminSeatAvailable(tx, organisationId);
        }

        const updated = await tx.user.update({
          where: { id: target.id },
          data: { role },
          select: USER_SELECT,
        });
        if (role === UserRole.TECHNICIAN) {
          await ensureTechnicianProfile(tx, organisationId, updated.id);
        }
        return { user: updated, previousRole: target.role };
      });

      if (outcome.previousRole !== outcome.user.role) {
        await recordAuditLog({
          organisationId,
          actorId: auth.userId,
          actorRole: auth.role,
          action: "ADMIN_USER_ROLE_CHANGED",
          entityType: "User",
          entityId: outcome.user.id,
          requestId: getRequestId(req, res),
          metadata: { from: outcome.previousRole, to: outcome.user.role },
        });
      }

      res.status(200).json({ message: "Role updated successfully", user: outcome.user });
    } catch (error) {
      if (error instanceof AdminLimitError) {
        adminLimitResponse(res, error.currentAdmins);
        return;
      }
      if (error instanceof HttpError) {
        res.status(error.status).json({ code: error.code, message: error.message });
        return;
      }
      console.error("Role change error:", error);
      res.status(500).json({ message: "Role change failed" });
    }
  }
);

export default router;
