import { describe, expect, it } from "vitest";
import { assertSafeTestDatabaseUrl } from "./test-db-guard";

describe("assertSafeTestDatabaseUrl fail-closed guard", () => {
  const validTestUrl =
    "postgresql://deskops_test:deskops_test_password@localhost:5433/deskops_test?schema=public";

  it("rejects missing or blank TEST_DATABASE_URL without falling back", () => {
    expect(() => assertSafeTestDatabaseUrl(undefined)).toThrow(
      /TEST_DATABASE_URL must be defined/
    );
    expect(() => assertSafeTestDatabaseUrl("")).toThrow(
      /TEST_DATABASE_URL must be defined/
    );
  });

  it("rejects TEST_DATABASE_URL matching DATABASE_URL", () => {
    expect(() => assertSafeTestDatabaseUrl(validTestUrl, validTestUrl)).toThrow(
      /must not match DATABASE_URL/
    );
  });

  it("rejects non-5433 ports such as dev port 5432", () => {
    const devPortUrl =
      "postgresql://deskops_test:pass@localhost:5432/deskops_test";
    expect(() => assertSafeTestDatabaseUrl(devPortUrl)).toThrow(/port 5433/);
  });

  it("rejects non-localhost hosts", () => {
    const remoteUrl =
      "postgresql://deskops_test:pass@dpg-prod.oregon-postgres.render.com:5433/deskops_test";
    expect(() => assertSafeTestDatabaseUrl(remoteUrl)).toThrow(
      /must be localhost\/127\.0\.0\.1/
    );
  });

  it("rejects database names without 'test' or equal to 'deskops'", () => {
    const devDbNameUrl =
      "postgresql://deskops_test:pass@localhost:5433/deskops";
    expect(() => assertSafeTestDatabaseUrl(devDbNameUrl)).toThrow(
      /must contain 'test'/
    );
  });

  it("accepts valid isolated localhost:5433 test database URL", () => {
    expect(assertSafeTestDatabaseUrl(validTestUrl)).toBe(validTestUrl);
  });
});
