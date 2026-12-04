import { IncomingMessage, ServerResponse } from "node:http";
import pino, { DestinationStream, Logger, LoggerOptions } from "pino";
import pinoHttp, { HttpLogger } from "pino-http";

export const REDACT_PATHS = [
  "password",
  "*.password",
  "passwordHash",
  "*.passwordHash",
  "newPassword",
  "currentPassword",
  "secret",
  "*.secret",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "authorization",
  "*.authorization",
  "req.headers.authorization",
  "req.headers.cookie",
  'req.headers["x-email-signature"]',
  'req.headers["x-api-key"]',
  "headers.authorization",
  "headers.cookie",
  'headers["x-email-signature"]',
  "req.body.password",
  "req.body.accessToken",
  "req.body.refreshToken",
  "req.body.token",
  "req.body.secret",
  "env.JWT_ACCESS_SECRET",
  "env.EMAIL_WEBHOOK_SECRET",
  "env.EMAIL_REPLY_TOKEN_SECRET",
  "env.DATABASE_URL",
  "env.TEST_DATABASE_URL",
  "env.REDIS_URL",
  "env.SENTRY_DSN",
];

function resolveLogLevel(): string {
  if (process.env.LOG_LEVEL?.trim()) {
    return process.env.LOG_LEVEL.trim();
  }
  return process.env.NODE_ENV === "test" ? "silent" : "info";
}

export function buildLoggerOptions(): LoggerOptions {
  return {
    level: resolveLogLevel(),
    base: {
      service: "deskops-backend",
      env: process.env.NODE_ENV || "development",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
  };
}

export function createLogger(destination?: DestinationStream): Logger {
  const options = buildLoggerOptions();
  return destination ? pino(options, destination) : pino(options);
}

export const logger: Logger = createLogger();

export function createHttpLogger(customLogger: Logger = logger): HttpLogger {
  return pinoHttp({
    logger: customLogger,
    genReqId: (req: IncomingMessage, res: ServerResponse) => {
      const expressReq = req as IncomingMessage & { requestId?: string };
      const locals = (res as ServerResponse & { locals?: Record<string, unknown> })
        .locals;
      if (typeof locals?.requestId === "string" && locals.requestId) {
        return locals.requestId;
      }
      if (typeof expressReq.requestId === "string" && expressReq.requestId) {
        return expressReq.requestId;
      }
      return "unknown";
    },
    customProps: (req: IncomingMessage, res: ServerResponse) => {
      const expressReq = req as IncomingMessage & { requestId?: string };
      const locals = (res as ServerResponse & { locals?: Record<string, unknown> })
        .locals;
      const auth = locals?.auth as
        | { organisationId?: string; userId?: string }
        | undefined;
      return {
        requestId:
          (typeof locals?.requestId === "string" ? locals.requestId : null) ??
          expressReq.requestId ??
          "unknown",
        ...(auth?.organisationId ? { organisationId: auth.organisationId } : {}),
        ...(auth?.userId ? { userId: auth.userId } : {}),
      };
    },
    serializers: {
      req: (req) => ({
        method: req.method,
        url: req.url,
        headers: {
          host: req.headers?.host,
          "user-agent": req.headers?.["user-agent"],
          authorization: req.headers?.authorization,
          cookie: req.headers?.cookie,
          "x-request-id": req.headers?.["x-request-id"],
        },
      }),
      res: (res) => ({
        statusCode: res.statusCode,
      }),
    },
  });
}

export const httpLoggerMiddleware = createHttpLogger(logger);
