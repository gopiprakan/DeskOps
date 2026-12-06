import { describe, expect, it } from "vitest";
import {
  enforceTenantCreateData,
  enforceTenantUpdateData,
  getTenantOrganisationId,
  runWithTenantContext,
  scopeUniqueWhereWithTenant,
  scopeWhereWithTenant,
  TenantScopeError,
} from "./tenant-context";

describe("NFR-01 Tenant Context Middleware & Scoping Helpers", () => {
  it("isolates async tenant context per request and clears outside scope", async () => {
    expect(getTenantOrganisationId()).toBeUndefined();

    const [first, second] = await Promise.all([
      runWithTenantContext("org-alpha", async () => {
        await new Promise((r) => setTimeout(r, 10));
        return getTenantOrganisationId();
      }),
      runWithTenantContext("org-beta", async () => {
        await new Promise((r) => setTimeout(r, 5));
        return getTenantOrganisationId();
      }),
    ]);

    expect(first).toBe("org-alpha");
    expect(second).toBe("org-beta");
    expect(getTenantOrganisationId()).toBeUndefined();
  });

  it("wraps caller where clauses and unique selectors without allowing bypass", () => {
    expect(scopeWhereWithTenant(undefined, "org-1")).toEqual({
      organisationId: "org-1",
    });

    expect(
      scopeWhereWithTenant({ organisationId: "org-2", id: "t-1" }, "org-1")
    ).toEqual({
      AND: [{ organisationId: "org-2", id: "t-1" }, { organisationId: "org-1" }],
    });

    expect(scopeUniqueWhereWithTenant({ id: "t-1" }, "org-1")).toEqual({
      id: "t-1",
      AND: [{ organisationId: "org-1" }],
    });

    expect(() =>
      scopeUniqueWhereWithTenant({ id: "t-1", organisationId: "org-2" }, "org-1")
    ).toThrow(TenantScopeError);

    expect(() =>
      scopeUniqueWhereWithTenant(
        { organisationId_id: { organisationId: "org-2", id: "t-1" } },
        "org-1"
      )
    ).toThrow(TenantScopeError);
  });

  it("enforces tenant organisationId on creates and rejects cross-tenant writes/reassignments", () => {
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

    expect(() =>
      enforceTenantUpdateData({ organisationId: "org-2" }, "org-1")
    ).toThrow(TenantScopeError);
  });
});
