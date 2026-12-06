import { authenticate, AuthUser } from "../middleware/auth.middleware";
import { Router, Request, Response } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { prisma } from "../config/prisma";
import { getRequestId } from "../middleware/request-id.middleware";
import { recordAuditLog } from "../services/audit.service";
import {
  ACCESS_TOKEN_TTL_SECONDS,
  issueRefreshToken,
  RefreshTokenConfigError,
  revokeUserRefreshTokens,
  rotateRefreshToken,
  signAccessToken,
} from "../services/refresh-token.service";

const router = Router();

const loginSchema = z.object({
  organisationId: z.string().trim().min(1),
  email: z.string().trim().email(),
  password: z.string().min(1),
});

const refreshSchema = z
  .object({
    refreshToken: z.string().trim().min(16).max(512),
    organisationId: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

const logoutSchema = z
  .object({
    refreshToken: z.string().trim().min(16).max(512).optional(),
    allSessions: z.boolean().optional(),
  })
  .strict();

router.post("/auth/login", async (req: Request, res: Response) => {
  try {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        message: "Organisation ID, email and password are required",
      });
      return;
    }

    const { organisationId, email, password } = parsed.data;

    const secret = process.env.JWT_ACCESS_SECRET;

    if (!secret) {
      res.status(500).json({
        message: "Authentication configuration is missing",
      });
      return;
    }

    const user = await prisma.user.findUnique({
      where: {
        organisationId_email: {
          organisationId,
          email: email.toLowerCase(),
        },
      },
    });

    if (!user) {
      res.status(401).json({
        message: "Invalid login credentials",
      });
      return;
    }

    const passwordMatches = await bcrypt.compare(
      password,
      user.passwordHash
    );

    if (!passwordMatches) {
      res.status(401).json({
        message: "Invalid login credentials",
      });
      return;
    }

    const accessToken = signAccessToken(
      { id: user.id, organisationId: user.organisationId, role: user.role },
      secret
    );

    const issuedRefresh = await issueRefreshToken({
      organisationId: user.organisationId,
      userId: user.id,
    });

    await recordAuditLog({
      organisationId: user.organisationId,
      actorId: user.id,
      actorRole: user.role,
      action: "AUTH_LOGIN_SUCCESS",
      entityType: "User",
      entityId: user.id,
      requestId: getRequestId(req, res),
    });

    res.status(200).json({
      message: "Login successful",
      accessToken,
      refreshToken: issuedRefresh.refreshToken,
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: issuedRefresh.refreshExpiresIn,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        organisationId: user.organisationId,
      },
    });
  } catch (error) {
    if (error instanceof RefreshTokenConfigError) {
      res.status(500).json({ message: error.message });
      return;
    }
    console.error("Login error:", error);

    res.status(500).json({
      message: "Login failed",
    });
  }
});

router.post("/auth/refresh", async (req: Request, res: Response) => {
  try {
    const parsed = refreshSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        message: "Valid refreshToken is required",
      });
      return;
    }

    const secret = process.env.JWT_ACCESS_SECRET;
    if (!secret) {
      res.status(500).json({
        message: "Authentication configuration is missing",
      });
      return;
    }

    const result = await rotateRefreshToken({
      refreshToken: parsed.data.refreshToken,
      expectedOrganisationId: parsed.data.organisationId,
    });

    if (result.type === "CROSS_TENANT") {
      res.status(404).json({
        message: "Refresh token not found",
      });
      return;
    }

    if (result.type === "INVALID") {
      res.status(401).json({
        message: "Invalid refresh token",
      });
      return;
    }

    if (result.type === "EXPIRED") {
      res.status(401).json({
        message: "Refresh token expired",
      });
      return;
    }

    if (result.type === "REUSE_DETECTED") {
      await recordAuditLog({
        organisationId: result.organisationId,
        actorId: result.userId,
        action: "AUTH_REFRESH_REUSE_REVOKED",
        entityType: "RefreshTokenFamily",
        entityId: result.familyId,
        requestId: getRequestId(req, res),
      });
      res.status(401).json({
        message: "Refresh token reuse detected; session revoked",
      });
      return;
    }

    const accessToken = signAccessToken(
      {
        id: result.user.id,
        organisationId: result.user.organisationId,
        role: result.user.role,
      },
      secret
    );

    res.status(200).json({
      message: "Token refreshed successfully",
      accessToken,
      refreshToken: result.refreshToken,
      tokenType: "Bearer",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      refreshExpiresIn: result.refreshExpiresIn,
      user: result.user,
    });
  } catch (error) {
    if (error instanceof RefreshTokenConfigError) {
      res.status(500).json({ message: error.message });
      return;
    }
    console.error("Token refresh error:", error);
    res.status(500).json({
      message: "Token refresh failed",
    });
  }
});

router.post("/auth/logout", authenticate, async (req: Request, res: Response) => {
  try {
    const auth = res.locals.auth as AuthUser;
    const parsed = logoutSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({
        message: "Invalid logout payload",
      });
      return;
    }

    const result = await revokeUserRefreshTokens({
      organisationId: auth.organisationId,
      userId: auth.userId,
      refreshToken: parsed.data.refreshToken,
      allSessions: parsed.data.allSessions,
    });

    if (!result.found) {
      res.status(404).json({
        message: "Refresh token not found",
      });
      return;
    }

    await recordAuditLog({
      organisationId: auth.organisationId,
      actorId: auth.userId,
      actorRole: auth.role,
      action: "AUTH_LOGOUT",
      entityType: "User",
      entityId: auth.userId,
      requestId: getRequestId(req, res),
      metadata: {
        revokedSessions: result.revokedCount,
        allSessions: Boolean(parsed.data.allSessions || !parsed.data.refreshToken),
      },
    });

    res.status(200).json({
      message: "Logged out successfully",
      revokedSessions: result.revokedCount,
    });
  } catch (error) {
    console.error("Logout error:", error);
    res.status(500).json({
      message: "Logout failed",
    });
  }
});

router.get("/auth/me", authenticate, (_req: Request, res: Response) => {
  res.status(200).json({
    message: "Authentication successful",
    user: res.locals.auth,
  });
});

export default router;
