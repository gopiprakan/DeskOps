import { describe, expect, it } from "vitest";
import {
  enforceTenantCreateData,
  getTenantOrganisationId,
  runWithTenantContext,
  scopeWhereWithTenant,
  TenantScopeError,
} from "./tenant-context";

describe("NFR-01 Tenant Context Middleware & Scoping Helpers", () => {
  it("isolates async tenant context per request and clears outside scope", async () => {
    expect(getTenantOrganisationId()).toBeUndefined();

    const inside = await runWithTenantContext("org-alpha", async () => {
      await Promise.resolve();
      return getTenantOrganisationId();
    });

    expect(inside).toBe("org-alpha");
    expect(getTenantOrganisationId()).toBeUndefined();
  });

  it("wraps caller where clauses with AND so OR or mismatched tenant IDs cannot bypass scoping", () => {
    expect(scopeWhereWithTenant(undefined, "org-1")).toEqual({
      organisationId: "org-1",
    });

    expect(
      scopeWhereWithTenant({ organisationId: "org-2", id: "t-1" }, "org-1")
    ).toEqual({
      AND: [{ organisationId: "org-2", id: "t-1" }, { organisationId: "org-1" }],
    });
  });

  it("injects tenant organisationId on writes and rejects cross-tenant writes", () => {
    expect(enforceTenantCreateData({ title: "A" }, "org-1")).toEqual({
      title: "A",
      organisationId: "org-1",
    });

    expect(() =>
      enforceTenantCreateData(
        { title: "Cross", organisationId: "org-2" },
        "org-1"
      )
    ).toThrow(TenantScopeError);
  });
});
