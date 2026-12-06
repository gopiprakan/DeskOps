import http from "node:http";
import { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "../config/logger";
import { captureExceptionWithContext } from "../config/sentry";

export const ErrorCode = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  UNPROCESSABLE_ENTITY: "UNPROCESSABLE_ENTITY",
  IDEMPOTENCY_CONFLICT: "IDEMPOTENCY_CONFLICT",
  IDEMPOTENCY_IN_PROGRESS: "IDEMPOTENCY_IN_PROGRESS",
  TOO_MANY_REQUESTS: "TOO_MANY_REQUESTS",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type ApiErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode] | string;

export interface ApiErrorBody {
  code: string;
  message: string;
  requestId: string;
  details?: unknown;
}

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "AppError";
  }
}

export function defaultErrorCodeForStatus(status: number): string {
  switch (status) {
    case 400:
      return ErrorCode.VALIDATION_ERROR;
    case 401:
      return ErrorCode.UNAUTHORIZED;
    case 403:
      return ErrorCode.FORBIDDEN;
    case 404:
      return ErrorCode.NOT_FOUND;
    case 409:
      return ErrorCode.CONFLICT;
    case 422:
      return ErrorCode.UNPROCESSABLE_ENTITY;
    case 429:
      return ErrorCode.TOO_MANY_REQUESTS;
    case 503:
      return ErrorCode.SERVICE_UNAVAILABLE;
    default:
      return ErrorCode.INTERNAL_ERROR;
  }
}

export function normalizeErrorEnvelope(
  status: number,
  body: unknown,
  requestId: string
): Record<string, unknown> {
  const defaultMessage = http.STATUS_CODES[status] ?? "Request failed";

  if (typeof body === "object" && body !== null && !Array.isArray(body)) {
    const record = body as Record<string, unknown>;
    const existingError =
      typeof record.error === "object" &&
      record.error !== null &&
      !Array.isArray(record.error)
        ? (record.error as Record<string, unknown>)
        : null;

    if (existingError) {
      const code =
        typeof existingError.code === "string" && existingError.code
          ? existingError.code
          : defaultErrorCodeForStatus(status);
      const message =
        typeof existingError.message === "string" && existingError.message
          ? existingError.message
          : typeof record.message === "string" && record.message
            ? record.message
            : defaultMessage;

      return {
        ...record,
        message: typeof record.message === "string" ? record.message : message,
        error: {
          ...existingError,
          code,
          message,
          requestId,
        },
      };
    }

    const message =
      typeof record.message === "string" && record.message
        ? record.message
        : typeof record.error === "string" && record.error
          ? record.error
          : defaultMessage;
    const code =
      typeof record.code === "string" && record.code
        ? record.code
        : defaultErrorCodeForStatus(status);

    return {
      ...record,
      message,
      error: {
        code,
        message,
        requestId,
        ...(record.details !== undefined ? { details: record.details } : {}),
      },
    };
  }

  const message =
    typeof body === "string" && body.trim() ? body.trim() : defaultMessage;

  return {
    message,
    error: {
      code: defaultErrorCodeForStatus(status),
      message,
      requestId,
    },
  };
}

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown
): void {
  const requestId =
    typeof res.locals.requestId === "string" ? res.locals.requestId : "unknown";

  res.status(status).json({
    message,
    error: {
      code,
      message,
      requestId,
      ...(details !== undefined ? { details } : {}),
    },
  });
}

export function notFoundHandler(req: Request, res: Response): void {
  sendError(
    res,
    404,
    ErrorCode.NOT_FOUND,
    `Route not found: ${req.method} ${req.originalUrl.split("?")[0]}`
  );
}

export function globalErrorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    sendError(res, err.status, err.code, err.message, err.details);
    return;
  }

  if (err instanceof ZodError) {
    sendError(res, 400, ErrorCode.VALIDATION_ERROR, "Invalid request payload", {
      issues: err.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
    return;
  }

  if (err instanceof SyntaxError && "status" in err && err.status === 400) {
    sendError(res, 400, ErrorCode.VALIDATION_ERROR, "Malformed JSON payload");
    return;
  }

  if (
    typeof err === "object" &&
    err !== null &&
    "message" in err &&
    typeof err.message === "string" &&
    err.message.includes("not allowed by CORS policy")
  ) {
    sendError(res, 403, ErrorCode.FORBIDDEN, err.message);
    return;
  }

  const requestId =
    typeof res.locals.requestId === "string" ? res.locals.requestId : "unknown";
  const auth = res.locals.auth as
    | { organisationId?: string; userId?: string }
    | undefined;

  logger.error(
    {
      err,
      requestId,
      ...(auth?.organisationId ? { organisationId: auth.organisationId } : {}),
      ...(auth?.userId ? { userId: auth.userId } : {}),
    },
    "Unhandled Express error"
  );
  captureExceptionWithContext(err, {
    requestId,
    organisationId: auth?.organisationId,
    userId: auth?.userId,
  });
  sendError(res, 500, ErrorCode.INTERNAL_ERROR, "Internal server error");
}
