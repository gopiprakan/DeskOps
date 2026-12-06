import { AsyncLocalStorage } from "node:async_hooks";

export interface TenantContext {
  organisationId: string;
}

const tenantStorage = new AsyncLocalStorage<TenantContext>();

export class TenantScopeError extends Error {
  constructor(message = "Cross-tenant data access denied") {
    super(message);
    this.name = "TenantScopeError";
  }
}

/**
 * Binds an authenticated organisationId to the async execution context of the current request.
 */
export function runWithTenantContext<T>(organisationId: string, fn: () => T): T {
  return tenantStorage.run({ organisationId }, fn);
}

export function getTenantOrganisationId(): string | undefined {
  return tenantStorage.getStore()?.organisationId;
}

/**
 * Combines caller `where` filters with mandatory `{ organisationId }` using AND
 * so caller-provided OR clauses or mismatched tenant IDs cannot bypass scoping.
 */
export function scopeWhereWithTenant(
  where: Record<string, unknown> | undefined,
  organisationId: string
): Record<string, unknown> {
  if (!where || Object.keys(where).length === 0) {
    return { organisationId };
  }
  return {
    AND: [where, { organisationId }],
  };
}

/**
 * Scopes `WhereUniqueInput` while keeping top-level unique identifiers intact
 * (`extendedWhereUnique`), blocking cross-tenant scalar or compound keys.
 */
export function scopeUniqueWhereWithTenant(
  where: Record<string, unknown> | undefined,
  organisationId: string
): Record<string, unknown> {
  if (!where) {
    throw new TenantScopeError("Missing where clause in tenant-scoped mutation");
  }

  if (
    "organisationId" in where &&
    where.organisationId !== undefined &&
    where.organisationId !== organisationId
  ) {
    throw new TenantScopeError("Cross-tenant unique lookup or mutation blocked");
  }

  for (const val of Object.values(where)) {
    if (
      val &&
      typeof val === "object" &&
      !Array.isArray(val) &&
      "organisationId" in (val as Record<string, unknown>) &&
      (val as { organisationId?: unknown }).organisationId !== organisationId
    ) {
      throw new TenantScopeError(
        "Cross-tenant composite-key lookup or mutation blocked"
      );
    }
  }

  const existingAnd = Array.isArray(where.AND)
    ? where.AND
    : where.AND !== undefined
      ? [where.AND]
      : [];

  return {
    ...where,
    AND: [...existingAnd, { organisationId }],
  };
}

export function enforceTenantCreateData(
  data: unknown,
  organisationId: string
): unknown {
  if (Array.isArray(data)) {
    return data.map((item) => enforceTenantCreateData(item, organisationId));
  }
  if (data && typeof data === "object") {
    const rec = data as Record<string, unknown>;
    if (
      rec.organisationId !== undefined &&
      rec.organisationId !== organisationId
    ) {
      throw new TenantScopeError(
        "Refused cross-tenant write outside authenticated organisation context"
      );
    }
    return { ...rec, organisationId };
  }
  return data;
}

export function enforceTenantUpdateData(
  data: unknown,
  organisationId: string
): unknown {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const rec = data as Record<string, unknown>;
    if (
      rec.organisationId !== undefined &&
      rec.organisationId !== organisationId
    ) {
      throw new TenantScopeError(
        "Refused cross-tenant organisationId reassignment"
      );
    }
  }
  return data;
}
