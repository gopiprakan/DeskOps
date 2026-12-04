/**
 * Fail-closed guard ensuring integration tests and test cleanup scripts
 * never connect to, migrate, or truncate a development or staging database.
 * Error messages intentionally omit full URLs and credentials.
 */
export function assertSafeTestDatabaseUrl(
  testDbUrl: string | undefined,
  devDbUrl?: string
): string {
  if (!testDbUrl || !testDbUrl.trim()) {
    throw new Error(
      "Safety check failed: TEST_DATABASE_URL must be defined for integration tests (never falls back to DATABASE_URL)."
    );
  }

  if (devDbUrl && testDbUrl === devDbUrl) {
    throw new Error(
      "Safety check failed: TEST_DATABASE_URL must not match DATABASE_URL."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(testDbUrl);
  } catch {
    throw new Error(
      "Safety check failed: TEST_DATABASE_URL is not a valid connection URL."
    );
  }

  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error(
      `Safety check failed: unsupported database protocol '${parsed.protocol}'.`
    );
  }

  if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1") {
    throw new Error(
      `Safety check failed: integration database host must be localhost/127.0.0.1, got '${parsed.hostname}'.`
    );
  }

  if (parsed.port !== "5433") {
    throw new Error(
      `Safety check failed: integration database must use isolated port 5433, got '${parsed.port || "default"}'.`
    );
  }

  const dbName = parsed.pathname.replace(/^\//, "");
  if (!dbName.toLowerCase().includes("test") || dbName === "deskops") {
    throw new Error(
      `Safety check failed: integration database name '${dbName || "(empty)"}' must contain 'test' and cannot be 'deskops'.`
    );
  }

  return testDbUrl;
}
