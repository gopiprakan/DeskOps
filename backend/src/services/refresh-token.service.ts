import crypto from "node:crypto";
import * as jwt from "jsonwebtoken";
import { Prisma, UserRole } from "@prisma/client";
import { prisma } from "../config/prisma";

const DEFAULT_REFRESH_TTL_DAYS = 7;

export const ACCESS_TOKEN_TTL_SECONDS = 900;

export class RefreshTokenConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RefreshTokenConfigError";
  }
}

export function getRefreshTokenTtlSeconds(): number {
  const raw = process.env.REFRESH_TOKEN_TTL_DAYS;
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_REFRESH_TTL_DAYS * 24 * 60 * 60;
  }
  const days = Number(raw);
  if (!Number.isInteger(days) || days <= 0 || days > 365) {
    throw new RefreshTokenConfigError(
      "REFRESH_TOKEN_TTL_DAYS must be a positive integer between 1 and 365"
    );
  }
  return days * 24 * 60 * 60;
}

export function hashRefreshToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateRawRefreshToken(): string {
  return `rt_${crypto.randomBytes(48).toString("base64url")}`;
}

export function signAccessToken(
  user: { id: string; organisationId: string; role: UserRole },
  secret: string
): string {
  return jwt.sign(
    {
      organisationId: user.organisationId,
      role: user.role,
    },
    secret,
    {
      subject: user.id,
      algorithm: "HS256",
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      jwtid: crypto.randomUUID(),
    }
  );
}

export async function issueRefreshToken(params: {
  organisationId: string;
  userId: string;
  familyId?: string;
}): Promise<{
  id: string;
  familyId: string;
  refreshToken: string;
  refreshExpiresIn: number;
}> {
  const ttlSeconds = getRefreshTokenTtlSeconds();
  const refreshToken = generateRawRefreshToken();
  const tokenHash = hashRefreshToken(refreshToken);
  const familyId = params.familyId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const created = await prisma.refreshToken.create({
    data: {
      organisationId: params.organisationId,
      userId: params.userId,
      familyId,
      tokenHash,
      expiresAt,
    },
    select: {
      id: true,
      familyId: true,
    },
  });

  return {
    id: created.id,
    familyId: created.familyId,
    refreshToken,
    refreshExpiresIn: ttlSeconds,
  };
}

export type RotateRefreshResult =
  | { type: "INVALID" }
  | { type: "CROSS_TENANT" }
  | { type: "EXPIRED" }
  | { type: "REUSE_DETECTED"; organisationId: string; userId: string; familyId: string }
  | {
      type: "ROTATED";
      user: {
        id: string;
        organisationId: string;
        name: string;
        email: string;
        role: UserRole;
      };
      refreshToken: string;
      refreshExpiresIn: number;
    };

export async function rotateRefreshToken(params: {
  refreshToken: string;
  expectedOrganisationId?: string;
}): Promise<RotateRefreshResult> {
  const ttlSeconds = getRefreshTokenTtlSeconds();
  const tokenHash = hashRefreshToken(params.refreshToken);
  const now = new Date();

  const txResult = await prisma.$transaction(async (tx) => {
    const existing = await tx.refreshToken.findUnique({
      where: { tokenHash },
      include: {
        user: {
          select: {
            id: true,
            organisationId: true,
            name: true,
            email: true,
            role: true,
          },
        },
      },
    });

    if (!existing) {
      return { type: "INVALID" as const };
    }

    if (
      params.expectedOrganisationId &&
      existing.organisationId !== params.expectedOrganisationId
    ) {
      return { type: "CROSS_TENANT" as const };
    }

    if (existing.revokedAt !== null) {
      await tx.refreshToken.updateMany({
        where: {
          organisationId: existing.organisationId,
          familyId: existing.familyId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      return {
        type: "REUSE_DETECTED" as const,
        organisationId: existing.organisationId,
        userId: existing.userId,
        familyId: existing.familyId,
      };
    }

    if (existing.expiresAt <= now) {
      await tx.refreshToken.updateMany({
        where: {
          id: existing.id,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      return { type: "EXPIRED" as const };
    }

    const claimed = await tx.refreshToken.updateMany({
      where: {
        id: existing.id,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      data: { revokedAt: now },
    });

    if (claimed.count !== 1) {
      await tx.refreshToken.updateMany({
        where: {
          organisationId: existing.organisationId,
          familyId: existing.familyId,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });

      return {
        type: "REUSE_DETECTED" as const,
        organisationId: existing.organisationId,
        userId: existing.userId,
        familyId: existing.familyId,
      };
    }

    const nextRawToken = generateRawRefreshToken();
    const nextTokenHash = hashRefreshToken(nextRawToken);
    const nextExpiresAt = new Date(now.getTime() + ttlSeconds * 1000);

    const nextRecord = await tx.refreshToken.create({
      data: {
        organisationId: existing.organisationId,
        userId: existing.userId,
        familyId: existing.familyId,
        tokenHash: nextTokenHash,
        expiresAt: nextExpiresAt,
      },
      select: { id: true },
    });

    await tx.refreshToken.update({
      where: { id: existing.id },
      data: { replacedByTokenId: nextRecord.id },
    });

    return {
      type: "ROTATED" as const,
      user: existing.user,
      refreshToken: nextRawToken,
      refreshExpiresIn: ttlSeconds,
    };
  }, {
    isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  });

  return txResult;
}

export async function revokeUserRefreshTokens(params: {
  organisationId: string;
  userId: string;
  refreshToken?: string;
  allSessions?: boolean;
}): Promise<{ found: boolean; revokedCount: number }> {
  const now = new Date();

  if (params.allSessions || !params.refreshToken) {
    const result = await prisma.refreshToken.updateMany({
      where: {
        organisationId: params.organisationId,
        userId: params.userId,
        revokedAt: null,
      },
      data: { revokedAt: now },
    });
    return { found: true, revokedCount: result.count };
  }

  const tokenHash = hashRefreshToken(params.refreshToken);
  const existing = await prisma.refreshToken.findFirst({
    where: {
      organisationId: params.organisationId,
      userId: params.userId,
      tokenHash,
    },
    select: {
      id: true,
      familyId: true,
    },
  });

  if (!existing) {
    return { found: false, revokedCount: 0 };
  }

  const result = await prisma.refreshToken.updateMany({
    where: {
      organisationId: params.organisationId,
      userId: params.userId,
      familyId: existing.familyId,
      revokedAt: null,
    },
    data: { revokedAt: now },
  });

  return { found: true, revokedCount: result.count };
}
