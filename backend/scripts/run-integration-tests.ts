import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import dotenv from "dotenv";
import { assertSafeTestDatabaseUrl } from "../src/config/test-db-guard";

const backendDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(backendDir, "..");
const testComposeFile = path.join(repoRoot, "docker-compose.test.yml");
const envTestPath = path.join(backendDir, ".env.test");

function loadTestOnlyEnv(): void {
  if (fs.existsSync(envTestPath)) {
    const parsed = dotenv.parse(fs.readFileSync(envTestPath, "utf8"));
    if (!process.env.TEST_DATABASE_URL && parsed.TEST_DATABASE_URL) {
      process.env.TEST_DATABASE_URL = parsed.TEST_DATABASE_URL;
    }
    if (!process.env.JWT_ACCESS_SECRET && parsed.JWT_ACCESS_SECRET) {
      process.env.JWT_ACCESS_SECRET = parsed.JWT_ACCESS_SECRET;
    }
  }
}

function runCommand(
  cmd: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv
): void {
  execFileSync(cmd, args, {
    cwd,
    env,
    stdio: "inherit",
    shell: process.platform === "win32",
  });
}

function main(): void {
  loadTestOnlyEnv();

  // Fail-closed check before touching Docker, Prisma, or test runners.
  const safeTestDbUrl = assertSafeTestDatabaseUrl(
    process.env.TEST_DATABASE_URL,
    process.env.DATABASE_URL
  );

  const jwtSecret =
    process.env.JWT_ACCESS_SECRET ||
    "integration-test-jwt-secret-must-be-at-least-32-chars";

  const skipDocker = process.env.SKIP_TEST_DOCKER === "true";

  if (!skipDocker) {
    console.log("Starting disposable PostgreSQL test container (port 5433)...");
    runCommand(
      "docker",
      ["compose", "-f", testComposeFile, "up", "-d", "--wait"],
      repoRoot,
      process.env
    );
  }

  try {
    console.log("Deploying Prisma migrations to isolated test database...");
    // Pass DATABASE_URL ONLY to prisma migrate deploy subprocess, pointing strictly to safeTestDbUrl.
    const migrateEnv: NodeJS.ProcessEnv = {
      ...process.env,
      DATABASE_URL: safeTestDbUrl,
    };
    runCommand(
      "npx",
      ["prisma", "migrate", "deploy"],
      backendDir,
      migrateEnv
    );

    console.log("Running PostgreSQL integration test suite...");
    // Strip DATABASE_URL so the app and test harness exclusively use TEST_DATABASE_URL.
    const testEnv: NodeJS.ProcessEnv = { ...process.env };
    delete testEnv.DATABASE_URL;
    testEnv.NODE_ENV = "test";
    testEnv.DESKOPS_INTEGRATION_TEST = "true";
    testEnv.TEST_DATABASE_URL = safeTestDbUrl;
    testEnv.JWT_ACCESS_SECRET = jwtSecret;

    runCommand(
      "npx",
      ["vitest", "run", "tests/integration", "--no-file-parallelism"],
      backendDir,
      testEnv
    );
  } finally {
    if (!skipDocker) {
      console.log("Tearing down disposable PostgreSQL test container...");
      try {
        runCommand(
          "docker",
          ["compose", "-f", testComposeFile, "down", "-v"],
          repoRoot,
          process.env
        );
      } catch (cleanupErr) {
        console.error(
          "Warning: failed to tear down disposable test container cleanly:",
          cleanupErr instanceof Error ? cleanupErr.message : cleanupErr
        );
      }
    }
  }
}

main();
