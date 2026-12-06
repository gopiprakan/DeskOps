import crypto from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { IdempotencyState, Prisma } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthUser } from "./auth.middleware";
import { ErrorCode, sendError } from "./error-handler";

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const CONCURRENT_POLL_INTERVAL_MS = 25;
const CONCURRENT_POLL_MAX_ATTEMPTS = 20;

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (typeof value === "object" && value !== null) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalizeValue(entry);
      }
    }
    return sorted;
  }
  return value;
}

function hashRequestBody(body: unknown): string {
  const canonical = JSON.stringify(canonicalizeValue(body ?? {}));
  return crypto.createHash("sha256").update(canonical).digest("hex");
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function idempotencyMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  const rawKey = req.header("idempotency-key");
  if (rawKey === undefined) {
    next();
    return;
  }

  const key = rawKey.trim();
  if (!key || key.length > 128) {
    sendError(
      res,
      400,
      ErrorCode.VALIDATION_ERROR,
      "Idempotency-Key header must be between 1 and 128 characters"
    );
    return;
  }

  const auth = res.locals.auth as AuthUser | undefined;
  if (!auth?.organisationId) {
    sendError(res, 401, ErrorCode.UNAUTHORIZED, "Authentication required");
    return;
  }

  const organisationId = auth.organisationId;
  const method = req.method.toUpperCase();
  const path = req.originalUrl.split("?")[0] || req.path;
  const requestHash = hashRequestBody(req.body);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS);

  void (async () => {
    try {
      let recordId: string | null = null;

      try {
        const created = await prisma.idempotencyRecord.create({
          data: {
            organisationId,
            key,
            method,
            path,
            requestHash,
            state: IdempotencyState.IN_PROGRESS,
            expiresAt,
          },
        });
        recordId = created.id;
      } catch (err) {
        if (!isUniqueViolation(err)) {
          throw err;
        }

        let existing = await prisma.idempotencyRecord.findUnique({
          where: {
            organisationId_method_path_key: {
              organisationId,
              method,
              path,
              key,
            },
          },
        });

        if (existing && existing.expiresAt <= now) {
          await prisma.idempotencyRecord.deleteMany({
            where: {
              id: existing.id,
              expiresAt: { lte: now },
            },
          });
          const recreated = await prisma.idempotencyRecord.create({
            data: {
              organisationId,
              key,
              method,
              path,
              requestHash,
              state: IdempotencyState.IN_PROGRESS,
              expiresAt,
            },
          });
          recordId = recreated.id;
          existing = null;
        }

        if (existing) {
          if (existing.requestHash !== requestHash) {
            sendError(
              res,
              409,
              ErrorCode.IDEMPOTENCY_CONFLICT,
              "Idempotency-Key was already used with a different request payload"
            );
            return;
          }

          if (
            existing.state === IdempotencyState.COMPLETED &&
            existing.statusCode !== null
          ) {
            res.setHeader("Idempotent-Replayed", "true");
            res.status(existing.statusCode).json(existing.responseBody);
            return;
          }

          for (let attempt = 0; attempt < CONCURRENT_POLL_MAX_ATTEMPTS; attempt++) {
            await delay(CONCURRENT_POLL_INTERVAL_MS);
            const polled = await prisma.idempotencyRecord.findUnique({
              where: {
                organisationId_method_path_key: {
                  organisationId,
                  method,
                  path,
                  key,
                },
              },
            });

            if (!polled) {
              break;
            }
            if (
              polled.state === IdempotencyState.COMPLETED &&
              polled.statusCode !== null
            ) {
              res.setHeader("Idempotent-Replayed", "true");
              res.status(polled.statusCode).json(polled.responseBody);
              return;
            }
          }

          sendError(
            res,
            409,
            ErrorCode.IDEMPOTENCY_IN_PROGRESS,
            "A request with this Idempotency-Key is currently in progress"
          );
          return;
        }
      }

      if (!recordId) {
        sendError(
          res,
          409,
          ErrorCode.IDEMPOTENCY_IN_PROGRESS,
          "Concurrent idempotency conflict; please retry"
        );
        return;
      }

      const activeRecordId = recordId;
      let finalized = false;
      const originalJson = res.json.bind(res);

      res.json = ((body: unknown) => {
        if (finalized) {
          return originalJson(body);
        }
        finalized = true;

        const statusCode = res.statusCode || 200;
        if (statusCode >= 500) {
          void prisma.idempotencyRecord
            .deleteMany({ where: { id: activeRecordId } })
            .catch(() => {})
            .finally(() => {
              originalJson(body);
            });
          return res;
        }

        res.setHeader("Idempotent-Replayed", "false");
        const jsonPayload =
          body === undefined
            ? Prisma.JsonNull
            : (JSON.parse(JSON.stringify(body)) as Prisma.InputJsonValue);

        void prisma.idempotencyRecord
          .updateMany({
            where: { id: activeRecordId, state: IdempotencyState.IN_PROGRESS },
            data: {
              state: IdempotencyState.COMPLETED,
              statusCode,
              responseBody: jsonPayload,
            },
          })
          .catch(() => {})
          .finally(() => {
            originalJson(body);
          });

        return res;
      }) as Response["json"];

      res.on("close", () => {
        if (!finalized) {
          finalized = true;
          void prisma.idempotencyRecord
            .deleteMany({
              where: {
                id: activeRecordId,
                state: IdempotencyState.IN_PROGRESS,
              },
            })
            .catch(() => {});
        }
      });

      next();
    } catch (error) {
      next(error);
    }
  })();
}
