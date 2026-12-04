import { Writable } from "node:stream";
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sentryMocks = vi.hoisted(() => ({
  init: vi.fn(),
  captureException: vi.fn(),
  setTag: vi.fn(),
  setUser: vi.fn(),
}));

vi.mock("@sentry/node", () => ({
  init: sentryMocks.init,
  captureException: sentryMocks.captureException,
  withScope: (callback: (scope: { setTag: typeof sentryMocks.setTag; setUser: typeof sentryMocks.setUser }) => void) => {
    callback({
      setTag: sentryMocks.setTag,
      setUser: sentryMocks.setUser,
    });
  },
}));

import { createHttpLogger, createLogger } from "./logger";
import {
  captureExceptionWithContext,
  initSentry,
  isSentryEnabled,
  resetSentryForTests,
  scrubSensitiveData,
} from "./sentry";
import { requestIdMiddleware } from "../middleware/request-id.middleware";
import { globalErrorHandler } from "../middleware/error-handler";

describe("NFR-08 Observability: Pino Redaction, Request ID Logs & Sentry", () => {
  const origLogLevel = process.env.LOG_LEVEL;
  const origDsn = process.env.SENTRY_DSN;

  beforeEach(() => {
    vi.clearAllMocks();
    resetSentryForTests();
    delete process.env.SENTRY_DSN;
    process.env.LOG_LEVEL = "info";
  });

  afterEach(() => {
    if (origLogLevel === undefined) {
      delete process.env.LOG_LEVEL;
    } else {
      process.env.LOG_LEVEL = origLogLevel;
    }
    if (origDsn === undefined) {
      delete process.env.SENTRY_DSN;
    } else {
      process.env.SENTRY_DSN = origDsn;
    }
  });

  it("outputs structured JSON logs and redacts passwords, tokens, secrets, and auth headers", async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString("utf8"));
        callback();
      },
    });

    const log = createLogger(stream);
    log.info(
      {
        requestId: "req-log-1",
        password: "SuperSecretPassword!",
        refreshToken: "rt_plain_secret_token",
        accessToken: "jwt.secret.token",
        headers: {
          authorization: "Bearer secret-jwt",
          cookie: "sid=secret-cookie",
        },
        nested: {
          secret: "webhook-hmac-secret",
          token: "reply-token",
        },
      },
      "Test audit event"
    );

    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]!);
    expect(parsed.requestId).toBe("req-log-1");
    expect(parsed.password).toBe("[REDACTED]");
    expect(parsed.refreshToken).toBe("[REDACTED]");
    expect(parsed.accessToken).toBe("[REDACTED]");
    expect(parsed.headers.authorization).toBe("[REDACTED]");
    expect(parsed.headers.cookie).toBe("[REDACTED]");
    expect(parsed.nested.secret).toBe("[REDACTED]");
    expect(parsed.nested.token).toBe("[REDACTED]");
    expect(lines[0]).not.toContain("SuperSecretPassword!");
    expect(lines[0]).not.toContain("rt_plain_secret_token");
    expect(lines[0]).not.toContain("Bearer secret-jwt");
  });

  it("attaches requestId to HTTP logs and error envelopes while redacting Authorization headers", async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _encoding, callback) {
        lines.push(chunk.toString("utf8"));
        callback();
      },
    });

    const testLogger = createLogger(stream);
    const miniApp = express();
    miniApp.use(requestIdMiddleware);
    miniApp.use(createHttpLogger(testLogger));
    miniApp.get("/boom", () => {
      throw new Error("Simulated failure");
    });
    miniApp.use(globalErrorHandler);

    const res = await request(miniApp)
      .get("/boom")
      .set("X-Request-Id", "obs-req-99")
      .set("Authorization", "Bearer top-secret-bearer");

    expect(res.status).toBe(500);
    expect(res.body.error.requestId).toBe("obs-req-99");

    const httpLog = lines.map((l) => JSON.parse(l)).find((entry) => entry.req);
    expect(httpLog).toBeDefined();
    expect(httpLog.requestId).toBe("obs-req-99");
    expect(httpLog.req.headers.authorization).toBe("[REDACTED]");
    expect(JSON.stringify(httpLog)).not.toContain("top-secret-bearer");
  });

  it("initializes Sentry conditionally from SENTRY_DSN, tags requestId/tenant, and scrubs sensitive payloads", () => {
    expect(initSentry()).toBe(false);
    expect(isSentryEnabled()).toBe(false);
    expect(sentryMocks.init).not.toHaveBeenCalled();

    process.env.SENTRY_DSN = "https://public@example.ingest.sentry.io/123";
    process.env.SENTRY_ENVIRONMENT = "staging";
    process.env.SENTRY_TRACES_SAMPLE_RATE = "0.25";

    expect(initSentry()).toBe(true);
    expect(isSentryEnabled()).toBe(true);
    expect(sentryMocks.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: "https://public@example.ingest.sentry.io/123",
        environment: "staging",
        tracesSampleRate: 0.25,
      })
    );

    const err = new Error("Unexpected error");
    captureExceptionWithContext(err, {
      requestId: "req-sentry-1",
      organisationId: "org-99",
      userId: "user-42",
    });
    expect(sentryMocks.setTag).toHaveBeenCalledWith("requestId", "req-sentry-1");
    expect(sentryMocks.setTag).toHaveBeenCalledWith("organisationId", "org-99");
    expect(sentryMocks.setUser).toHaveBeenCalledWith({ id: "user-42" });
    expect(sentryMocks.captureException).toHaveBeenCalledWith(err);

    const scrubbed = scrubSensitiveData({
      authorization: "Bearer secret",
      password: "pw",
      safeField: "keep-me",
    }) as Record<string, unknown>;
    expect(scrubbed.authorization).toBe("[REDACTED]");
    expect(scrubbed.password).toBe("[REDACTED]");
    expect(scrubbed.safeField).toBe("keep-me");
  });
});
