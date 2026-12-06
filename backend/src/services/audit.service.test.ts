import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeAuditCursor,
  encodeAuditCursor,
  recordAuditLog,
} from "./audit.service";

describe("Audit Service Helpers (NFR-09)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("encodes and decodes valid cursors and rejects malformed cursors", () => {
    const ts = new Date("2026-12-04T10:00:00.000Z");
    const encoded = encodeAuditCursor({ createdAt: ts, id: "audit-99" });
    const decoded = decodeAuditCursor(encoded);

    expect(decoded).toEqual({ createdAt: ts, id: "audit-99" });
    expect(decodeAuditCursor("not-valid-base64-json")).toBeNull();

    const invalidDateCursor = Buffer.from(
      JSON.stringify({ createdAt: "invalid-date", id: "a-1" }),
      "utf8"
    ).toString("base64url");
    expect(decodeAuditCursor(invalidDateCursor)).toBeNull();
  });

  it("handles missing audit client or database errors gracefully without throwing", async () => {
    expect(
      await recordAuditLog(
        {
          organisationId: "org-1",
          action: "TEST",
          entityType: "Ticket",
          entityId: "t-1",
        },
        {}
      )
    ).toBeNull();

    const failingDb = {
      auditLog: {
        create: vi.fn().mockRejectedValue(new Error("DB write error")),
      },
    };
    expect(
      await recordAuditLog(
        {
          organisationId: "org-1",
          action: "TEST",
          entityType: "Ticket",
          entityId: "t-1",
        },
        failingDb
      )
    ).toBeNull();
  });
});
