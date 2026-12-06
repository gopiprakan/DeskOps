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
