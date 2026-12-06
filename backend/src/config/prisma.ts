import { PrismaClient } from "@prisma/client";
import { assertSafeTestDatabaseUrl } from "./test-db-guard";
import {
  enforceTenantCreateData,
  enforceTenantUpdateData,
  getTenantOrganisationId,
  scopeUniqueWhereWithTenant,
  scopeWhereWithTenant,
  TenantScopeError,
} from "./tenant-context";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

const SCOPED_WHERE_READ_OPERATIONS = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "count",
  "aggregate",
  "groupBy",
]);

export function applyTenantIsolationExtension(base: PrismaClient): PrismaClient {
  return base.$extends({
    query: {
      $allModels: {
        async $allOperations({ operation, args, query }) {
          const organisationId = getTenantOrganisationId();
          if (!organisationId) {
            return query(args);
          }

          const typedArgs = (args ?? {}) as Record<string, unknown>;

          if (SCOPED_WHERE_READ_OPERATIONS.has(operation)) {
            return query({
              ...typedArgs,
              where: scopeWhereWithTenant(
                typedArgs.where as Record<string, unknown> | undefined,
                organisationId
              ),
            } as typeof args);
          }

          if (operation === "findUnique" || operation === "findUniqueOrThrow") {
            const scopedWhere = scopeUniqueWhereWithTenant(
              typedArgs.where as Record<string, unknown> | undefined,
              organisationId
            );
            const result = await query({
              ...typedArgs,
              where: scopedWhere,
            } as typeof args);
            if (
              result &&
              typeof result === "object" &&
              "organisationId" in result &&
              (result as { organisationId?: unknown }).organisationId !==
                organisationId
            ) {
              if (operation === "findUniqueOrThrow") {
                throw new TenantScopeError(
                  "Record does not belong to active tenant context"
                );
              }
              return null;
            }
            return result;
          }

          if (operation === "create" || operation === "createMany") {
            return query({
              ...typedArgs,
              data: enforceTenantCreateData(typedArgs.data, organisationId),
            } as typeof args);
          }

          if (operation === "updateMany") {
            return query({
              ...typedArgs,
              where: scopeWhereWithTenant(
                typedArgs.where as Record<string, unknown> | undefined,
                organisationId
              ),
              data: enforceTenantUpdateData(typedArgs.data, organisationId),
            } as typeof args);
          }

          if (operation === "deleteMany") {
            return query({
              ...typedArgs,
              where: scopeWhereWithTenant(
                typedArgs.where as Record<string, unknown> | undefined,
                organisationId
              ),
            } as typeof args);
          }

          if (operation === "update") {
            return query({
              ...typedArgs,
              where: scopeUniqueWhereWithTenant(
                typedArgs.where as Record<string, unknown> | undefined,
                organisationId
              ),
              data: enforceTenantUpdateData(typedArgs.data, organisationId),
            } as typeof args);
          }

          if (operation === "delete") {
            return query({
              ...typedArgs,
              where: scopeUniqueWhereWithTenant(
                typedArgs.where as Record<string, unknown> | undefined,
                organisationId
              ),
            } as typeof args);
          }

          if (operation === "upsert") {
            return query({
              ...typedArgs,
              where: scopeUniqueWhereWithTenant(
                typedArgs.where as Record<string, unknown> | undefined,
                organisationId
              ),
              create: enforceTenantCreateData(typedArgs.create, organisationId),
              update: enforceTenantUpdateData(typedArgs.update, organisationId),
            } as typeof args);
          }

          return query(args);
        },
      },
    },
  }) as unknown as PrismaClient;
}

function createPrismaClient(): PrismaClient {
  const baseClient =
    process.env.DESKOPS_INTEGRATION_TEST === "true"
      ? new PrismaClient({
          datasources: {
            db: {
              url: assertSafeTestDatabaseUrl(
                process.env.TEST_DATABASE_URL,
                process.env.DATABASE_URL
              ),
            },
          },
          log: ["error"],
        })
      : new PrismaClient({
          log:
            process.env.NODE_ENV === "development"
              ? ["query", "error", "warn"]
              : ["error"],
        });

  return applyTenantIsolationExtension(baseClient);
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
