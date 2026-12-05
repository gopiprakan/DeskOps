import * as Sentry from "@sentry/react";

const SENSITIVE_KEYS = new Set([
  "password",
  "accesstoken",
  "refreshtoken",
  "token",
  "authorization",
  "cookie",
]);

function scrubValue(input: unknown, depth = 0): unknown {
  if (depth > 5 || input === null || input === undefined) {
    return input;
  }
  if (Array.isArray(input)) {
    return input.map((item) => scrubValue(item, depth + 1));
  }
  if (typeof input === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      clean[key] = SENSITIVE_KEYS.has(key.toLowerCase())
        ? "[REDACTED]"
        : scrubValue(val, depth + 1);
    }
    return clean;
  }
  return input;
}

let initialized = false;

export function initFrontendSentry(): boolean {
  const dsn = import.meta.env.VITE_SENTRY_DSN?.trim();
  if (!dsn) {
    initialized = false;
    return false;
  }

  const rawRate = import.meta.env.VITE_SENTRY_TRACES_SAMPLE_RATE;
  const parsedRate = rawRate ? Number(rawRate) : 0;
  const tracesSampleRate =
    Number.isFinite(parsedRate) && parsedRate >= 0 && parsedRate <= 1
      ? parsedRate
      : 0;

  Sentry.init({
    dsn,
    environment:
      import.meta.env.VITE_SENTRY_ENVIRONMENT?.trim() ||
      import.meta.env.MODE ||
      "development",
    integrations: [Sentry.browserTracingIntegration()],
    tracesSampleRate,
    beforeSend(event) {
      if (event.request?.headers) {
        event.request.headers = scrubValue(event.request.headers) as Record<
          string,
          string
        >;
      }
      if (event.extra) {
        event.extra = scrubValue(event.extra) as Record<string, unknown>;
      }
      return event;
    },
  });

  initialized = true;
  return true;
}

export function isFrontendSentryEnabled(): boolean {
  return initialized;
}
