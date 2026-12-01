import { PrismaClient } from "@prisma/client";
import { assertSafeTestDatabaseUrl } from "./test-db-guard";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

function createPrismaClient(): PrismaClient {
  if (process.env.DESKOPS_INTEGRATION_TEST === "true") {
    const testUrl = assertSafeTestDatabaseUrl(
      process.env.TEST_DATABASE_URL,
      process.env.DATABASE_URL
    );
    return new PrismaClient({
      datasources: {
        db: { url: testUrl },
      },
      log: ["error"],
    });
  }

  return new PrismaClient({
    log:
      process.env.NODE_ENV === "development"
        ? ["query", "error", "warn"]
        : ["error"],
  });
}

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}

export default prisma;
