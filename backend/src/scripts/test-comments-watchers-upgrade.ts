import { PrismaClient } from "@prisma/client";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, copyFileSync, cpSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import request from "supertest";
import * as jwt from "jsonwebtoken";

async function main() {
  const raw = process.env.UPGRADE_TEST_DATABASE_URL;
  if (!raw || process.env.CI !== "true") throw new Error("CI-only disposable database required");
  const url = new URL(raw);
  if (url.hostname !== "localhost" || url.pathname !== "/deskops" || url.searchParams.get("schema") !== "upgrade_ci") throw new Error("Unexpected test database");
  process.env.DATABASE_URL = raw;
  process.env.JWT_ACCESS_SECRET = "upgrade-ci-test-only-secret";
  const temp = mkdtempSync(join(tmpdir(), "deskops-upgrade-"));
  const db = new PrismaClient();
  const migrations = [
    "20261117173215_init",
    "20261202170335_add_ticket_comments",
    "20261204120000_integrate_watchers_and_temperature",
    "20261204130000_add_technician_skills_and_coverage",
    "20261204140000_add_ticket_merge",
    "20261204150000_add_attachments",
    "20261204181907_add_inbound_email_messages",
    "20261204190345_add_idempotency_records",
    "20261204191741_add_refresh_tokens",
    "20261204192707_add_audit_logs",
    "20261206152039_add_follow_up_temperature_check",
  ];
  const deploy = () => execFileSync(resolve("node_modules/.bin/prisma"), ["migrate", "deploy", "--schema", join(temp, "schema.prisma")], { cwd: temp, stdio: "inherit", env: process.env });
  const applied = async () => (await db.$queryRaw<{ migration_name: string }[]>`SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`).map(x => x.migration_name);
  try {
    copyFileSync(resolve("prisma/schema.prisma"), join(temp, "schema.prisma"));
    mkdirSync(join(temp, "migrations"));
    copyFileSync(resolve("prisma/migrations/migration_lock.toml"), join(temp, "migrations/migration_lock.toml"));
    for (const m of migrations.slice(0, 2)) cpSync(resolve("prisma/migrations", m), join(temp, "migrations", m), { recursive: true });
    deploy();
    assert.deepEqual(await applied(), migrations.slice(0, 2));
    for (const org of ["a", "b"]) {
      await db.organisation.create({ data: { organisationId: org, name: org } });
      for (const [id, role] of [[org + "r", "RESIDENT"], [org + "t", "TECHNICIAN"], [org + "m", "MANAGER"]] as const) await db.user.create({ data: { id, organisationId: org, name: id, email: id + "@example.test", passwordHash: "fixture", role } });
      await db.property.create({ data: { id: org + "p", organisationId: org, name: "Property", address: "Fixture" } });
      await db.unit.create({ data: { id: org + "u", organisationId: org, propertyId: org + "p", unitNumber: "1" } });
      await db.$executeRaw`INSERT INTO "Ticket" ("id","organisationId","propertyId","unitId","createdById","assignedToId","title","description","updatedAt") VALUES (${org + "ticket"},${org},${org + "p"},${org + "u"},${org + "r"},${org + "t"},'Fixture','Fixture',CURRENT_TIMESTAMP)`;
    }
    await db.$executeRaw`INSERT INTO "TicketComment" ("id","organisationId","ticketId","authorId","body","visibility","createdAt") VALUES ('legacy','a','aticket','ar','original comment','PUBLIC','2026-12-01 10:00:00')`;
    for (const m of migrations.slice(2)) cpSync(resolve("prisma/migrations", m), join(temp, "migrations", m), { recursive: true });
    deploy();
    assert.deepEqual(await applied(), migrations);
    deploy();
    assert.deepEqual(await applied(), migrations);
    const old = await db.ticketComment.findUniqueOrThrow({ where: { id: "legacy" } });
    assert.equal(old.body, "original comment"); assert.equal(old.authorId, "ar"); assert.equal(old.ticketId, "aticket"); assert.equal(old.organisationId, "a"); assert.equal(old.visibility, "PUBLIC"); assert.equal(old.createdAt.toISOString(), "2026-12-01T10:00:00.000Z"); assert.equal(old.temperatureReading, null);
    assert.equal(old.isFollowUpCheck, false);
    const appModule = await import("../app.js");
    const app = ("default" in appModule.default ? appModule.default.default : appModule.default) as typeof import("../app.js").default;
    const { prisma } = await import("../config/prisma.js");
    try {
      const token = (id: string, role: string, org = "a") => "Bearer " + jwt.sign({ organisationId: org, role }, process.env.JWT_ACCESS_SECRET!, { subject: id, algorithm: "HS256" });
      const resident = token("ar", "RESIDENT"), tech = token("at", "TECHNICIAN"), outsider = token("bm", "MANAGER", "b");
      const c = "/api/v1/tickets/aticket/comments", w = "/api/v1/tickets/aticket/watchers";
      await request(app).post(c).set("Authorization", tech).send({ body: "internal", visibility: "INTERNAL", temperatureReading: 4.25 }).expect(201);
      const internal = await db.ticketComment.findFirstOrThrow({ where: { body: "internal", organisationId: "a" } }); assert.equal(internal.temperatureReading?.toString(), "4.25");
      const visible = await request(app).get(c).set("Authorization", resident).expect(200); assert.deepEqual(visible.body.comments.map((x: { id: string }) => x.id), ["legacy"]);
      const staff = await request(app).get(c).set("Authorization", tech).expect(200); assert.equal(staff.body.count, 2);
      await request(app).post(c).set("Authorization", resident).send({ body: "secret", visibility: "INTERNAL" }).expect(403);
      for (const body of [{ body: " " }, { body: "x".repeat(5001) }, { body: "x", temperatureReading: "4" }, { body: "x", temperatureReading: 10000 }]) await request(app).post(c).set("Authorization", resident).send(body).expect(400);
      await request(app).get(c).set("Authorization", outsider).expect(404);
      await request(app).post(c).set("Authorization", outsider).send({ body: "intrusion" }).expect(404);
      await request(app).post(w).set("Authorization", outsider).expect(404);
      await request(app).get(w).set("Authorization", outsider).expect(404);
      await request(app).delete(w).set("Authorization", outsider).expect(404);
      const subscriptions = await Promise.all([request(app).post(w).set("Authorization", resident), request(app).post(w).set("Authorization", resident)]);
      assert.deepEqual(subscriptions.map(x => x.status).sort(), [201, 409]);
      await request(app).post(w).set("Authorization", tech).expect(201);
      const list = await request(app).get(w).set("Authorization", resident).expect(200); assert.equal(list.body.count, 2);
      await request(app).delete(w).set("Authorization", resident).expect(200);
      assert.equal(await db.watcher.count({ where: { organisationId: "a", ticketId: "aticket", userId: "at" } }), 1);
      await request(app).delete(w).set("Authorization", resident).expect(404);
      await assert.rejects(db.watcher.create({ data: { organisationId: "a", ticketId: "aticket", userId: "br" } }), (e: unknown) => typeof e === "object" && e !== null && "code" in e && e.code === "P2003");
      await db.ticket.update({ where: { id: "aticket" }, data: { assignedToId: null } });
      await request(app).get(c).set("Authorization", tech).expect(404);
      await request(app).get(w).set("Authorization", tech).expect(403);
      assert.equal(await db.ticketComment.count({ where: { organisationId: "a", ticketId: "aticket" } }), 2);
      console.log("PASS: legacy data upgrade, migration replay, real PostgreSQL comments/watchers, tenant isolation, concurrent subscription and reassignment");
    } finally { await prisma.$disconnect(); }
  } finally { await db.$disconnect(); rmSync(temp, { recursive: true, force: true }); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
