import * as Sentry from "@sentry/node";
import { logger } from "./logger";

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "authorization",
  "cookie",
  "x-email-signature",
  "x-api-key",
  "accesstoken",
  "refreshtoken",
  "token",
  "secret",
]);

let sentryInitialized = false;

export function scrubSensitiveData(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubSensitiveData(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = scrubSensitiveData(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

export function isSentryEnabled(): boolean {
  return sentryInitialized;
}

export function initSentry(): boolean {
  const dsn = process.env.SENTRY_DSN?.trim();
  if (!dsn) {
    sentryInitialized = false;
    return false;
  }

  const rawRate = process.env.SENTRY_TRACES_SAMPLE_RATE;
  const parsedRate = rawRate !== undefined && rawRate.trim() !== "" ? Number(rawRate) : 0;
  const tracesSampleRate =
    Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 1 ? parsedRate : 0;

  Sentry.init({
    dsn,
    environment: process.env.SENTRY_ENVIRONMENT?.trim() || process.env.NODE_ENV || "development",
    tracesSampleRate,
    beforeSend(event) {
      if (event.request?.headers) {
        event.request.headers = scrubSensitiveData(event.request.headers) as Record<string, string>;
      }
      if (event.request?.data) {
        event.request.data = scrubSensitiveData(event.request.data);
      }
      if (event.extra) {
        event.extra = scrubSensitiveData(event.extra) as Record<string, unknown>;
      }
      return event;
    },
  });

  sentryInitialized = true;
  logger.info(
    { environment: process.env.SENTRY_ENVIRONMENT?.trim() || process.env.NODE_ENV || "development" },
    "Sentry error monitoring initialized"
  );
  return true;
}

export function captureExceptionWithContext(
  error: unknown,
  context: {
    requestId?: string;
    organisationId?: string;
    userId?: string;
  } = {}
): void {
  if (!sentryInitialized) {
    return;
  }

  Sentry.withScope((scope) => {
    if (context.requestId) {
      scope.setTag("requestId", context.requestId);
    }
    if (context.organisationId) {
      scope.setTag("organisationId", context.organisationId);
    }
    if (context.userId) {
      scope.setUser({ id: context.userId });
    }
    Sentry.captureException(error);
  });
}

export function resetSentryForTests(): void {
  sentryInitialized = false;
}
