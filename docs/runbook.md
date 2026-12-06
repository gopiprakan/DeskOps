# DeskOps Phase 1 Operational Runbook

This runbook documents deployment preflight, rollback, secret rotation, PostgreSQL backup/restore, BullMQ dead-letter replay, and dependency advisory management for DeskOps Phase 1.

---

## 1. Deployment Checklist & Health Verification

### Required Services
1. **PostgreSQL 16** (managed database)
2. **Redis 7** (BullMQ job queues `attachments` and `attachments-dlq`)
3. **Private S3-compatible bucket** (Cloudflare R2 or AWS S3 with CORS `PUT`, `GET`, `HEAD` enabled for the frontend origin)
4. **Backend API Web Service** (`node dist/index.js`)
5. **Attachment Worker** (`node dist/workers/attachments.js` with `poppler-utils` installed for PDF previews)
6. **Frontend Static Site** (built Vite bundle from `frontend/dist`)

### Production release on Render

Use the separate [production Blueprint](../render.production.yaml) for the verified main-branch release. The existing [staging Blueprint](../render.yaml) remains the rehearsal environment. The production file defines a static site, a Node 22 API and a Docker thumbnail worker. Automatic redeployment is off. The two Starter services incur charges if provisioned. Confirm the hosting choice with the team before importing this file.

1. Rehearse the release in staging. Record the reviewed commit, the three service deploy IDs and the URLs. Keep the verified database backup and previous deploy IDs for rollback.
2. Configure a separate production PostgreSQL database, Redis instance supporting BullMQ, private bucket and Sentry projects. Supply the API's required secret values in Render. The worker inherits its database, queue and storage settings from the API. Set the static site's API origin and frontend Sentry DSN at build time. Set both API and bucket CORS to the exact frontend origin.
3. Inspect the production migration history with the procedure below. A fresh API deployment runs the forward migrations before starting. Complete migrations before starting the worker. Deploy all three services at the same reviewed main commit.
4. Check the API endpoints below, then run a labelled sample ticket through resident creation, technician work, manager closure and duplicate merge. For a controlled ticket, first attempt closure without a follow-up comment, then add the reading and retry. Confirm the failed attempt leaves the ticket open and adds no closure event.
5. Record evidence from staging and production, including a PDF thumbnail, two-session update, worker recovery, Sentry event and a working login for each role. Share passwords through the submission portal or a private channel.

### Migration Preflight (Before Deploying New Code)
Never run `prisma migrate reset` or destructive schema drops against staging or production.

```bash
cd backend
# 1. Inspect current database migration history vs repository migrations
npx prisma migrate status

# 2. Apply pending forward migrations idempotently
npx prisma migrate deploy
```

If `npx prisma migrate status` reports drift or failed migrations:
- Halt deployment immediately.
- Take a full database snapshot (`pg_dump`) before reconciling `_prisma_migrations`.
- Reconcile using documented `prisma migrate resolve` procedures only after verifying schema SQL against backup.

### Post-Deploy Smoke Checks
1. Process liveness: `GET /health` → HTTP `200` (`{ "status": "ok" }`)
2. Database readiness: `GET /ready` → HTTP `200` (`{ "status": "ready", "database": "connected" }`)
3. OpenAPI spec availability: `GET /docs/openapi.json` → HTTP `200`
4. Verify structured Pino JSON logs emit `requestId` without leaking secrets (`password`, `authorization`, `refreshToken` redacted).

---

## 2. Rollback Procedures

1. **Application Rollback (API / Worker / Frontend):**
   - Trigger Render service rollback to the previous verified deploy snapshot for API, Worker, and Frontend simultaneously.
   - Keep database schema backward-compatible: Phase 1 migrations are additive (new tables, columns, indexes, triggers).
2. **Database Rollback (Last Resort):**
   - Restore the pre-deploy PostgreSQL snapshot / backup created before maintenance, rather than editing applied SQL files retroactively.
3. **Socket.io / Frontend Cache Clearing:**
   - Ensure `CORS_ORIGIN` includes the rolled-back frontend origin; clients automatically reconnect Socket.io and refresh tokens cleanly.

---

## 3. Secret Rotation

All secrets live outside Git in environment variables or secret managers:

| Secret | Impact of Rotation | Safe Procedure |
|---|---|---|
| `JWT_ACCESS_SECRET` | Invalidates active short-lived access tokens (`15m` default) | Rotate env var and restart API + WebSocket processes; frontend automatically calls `/api/v1/auth/refresh`. |
| `JWT_REFRESH_SECRET` | Metadata/hashing secret fallback | Update env var and redeploy API. Note: refresh tokens are hashed with SHA-256 and stored in `RefreshToken`. |
| `EMAIL_WEBHOOK_SECRET` | HMAC-SHA256 verification on `/api/v1/email/inbound` | Update inbound email forwarder secret + `EMAIL_WEBHOOK_SECRET` in coordinated window. |
| `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` | S3 presigned URLs & worker object reads | Issue a new least-privilege bucket IAM key pair, update API + Worker envs simultaneously, verify upload/download, then revoke old key. |
| `DATABASE_URL` / `REDIS_URL` | DB / queue connectivity | Rotate credentials in Render PostgreSQL / Redis dashboard, update API + Worker envs, verify `/ready`. |
| `SENTRY_DSN` | Error reporting destination | Update backend & `VITE_SENTRY_DSN` frontend env var cleanly. |

---

## 4. PostgreSQL Backups & Restore Verification

### Creating a Logical Backup (Docker or Managed Connection)
Keep backups **outside** the Git repository directory:

```bash
# Using Docker container directly without PowerShell encoding corruption:
docker exec deskops-postgres pg_dump -U deskops -d deskops -Fc -f /tmp/deskops-backup.dump
docker cp deskops-postgres:/tmp/deskops-backup.dump ../deskops-backup-$(date +%Y%m%d-%H%M%S).dump
```

### Verifying & Restoring a Backup
Test restores on a clean disposable database first:

```bash
pg_restore --list ../deskops-backup.dump
pg_restore --clean --if-exists --no-owner -U deskops_restore -d deskops_restore ../deskops-backup.dump
```

---

## 5. BullMQ Attachment Worker & Dead-Letter Queue (DLQ) Operations

### Normal Processing & Crash Recovery
- `POST /api/v1/tickets/:id/attachments/:attachmentId/complete` validates the uploaded object in private S3, moves it to `.../verified`, sets state `QUEUED`, and enqueues job ID `<attachmentId>` on `attachments` with `attempts: 4` and exponential backoff (`2000ms` base).
- If the worker restarts or crashes mid-queue, queued jobs remain durable in Redis and finish processing automatically once `node dist/workers/attachments.js` restarts.

### Terminal Failure & DLQ Replay
- If a job exhausts all attempts (e.g., transient S3 outage or missing Poppler binary), `attachments` marks the DB row `FAILED` and moves context to `attachments-dlq`.
- An `ADMIN` operator inspects tenant-scoped failures via **Admin → Failed Jobs** (`/admin/queues`) or API:
  - `GET /api/v1/admin/queues/failed?queue=attachments`
  - `GET /api/v1/admin/queues/failed?queue=attachments-dlq`
- Once the root cause is resolved (e.g., S3 connectivity or worker binary restored), replay the job via the UI **Replay Job** action or:
  ```bash
  POST /api/v1/admin/queues/attachments-dlq/jobs/<jobId>/replay
  Idempotency-Key: <unique-uuid>
  ```
- Replaying from `attachments-dlq` resets `Attachment.state` from `FAILED` to `QUEUED`, clears any stale failed primary job with matching `jobId`, re-enqueues the attachment on `attachments`, deletes the DLQ item, and records an immutable `ADMIN_FAILED_JOB_REPLAYED` `AuditLog` entry.

---

## 6. Dependency Advisory Triage (`npm audit`)

As of `2026-12-06`, `sharp` was upgraded cleanly to `^0.35.6`, resolving all three `sharp` parser advisories in backend production dependencies (verified against live PNG/JPEG/PDF thumbnail generation tests). Running `npm audit --omit=dev` (without `--force`) identifies two remaining upstream CLI/schema-tooling advisories (4 dependency-tree nodes under `prisma`). Breaking major upgrades (`npm audit fix --force`) are deferred to scheduled Phase 2 dependency maintenance pending mentor approval:

| Package | Advisory Summary | Scope / Risk Assessment & Current Mitigation |
|---|---|---|
| `prisma` (`@prisma/config` -> `deepmerge-ts <8.0.0`, `effect <=3.22.0`) | `GHSA-ggr8-5vv4-36mx` (stack exhaustion) and `GHSA-7589-6fvf-x4pw` (ReDoS), fixed only in breaking `prisma@7.10.1` | Build/CLI/migration tooling (`prisma.config.ts`) only; not exposed to untrusted user requests at runtime. Pinned on `prisma@^6.19.3`; requires mentor/Phase-2 approval for `prisma@7+` major upgrade. |
| `socket.io-client` (`ws`) | Transitive `ws` advisory (`GHSA-37g9-w4hg-h9qr`) in frontend/dev tooling | Kept on `4.8.4` matching server until upstream `engine.io-client` updates `ws`. Browser clients use native browser `WebSocket`, not Node `ws`. |
| `react-router` / `react-router-dom` | Advisories (`<=7.18.2`) primarily targeting SSR/framework loaders | DeskOps uses client-side SPA `BrowserRouter` only (no SSR hydration or `redirect()` loaders) with static `<Route>` paths. |
| `zod` (frontend `<4.6.6`) | Memory exhaustion on oversized constrained collections | Backend API enforces `zod@^4.6.7` server-side; frontend only validates bounded user forms before submission. |
| `vitest`, `vite`, `esbuild`, `tinypool` (frontend devDeps) | Resolved via `vitest@^5.1.0` + `@types/node@^26.6.11` | `npm audit` in `frontend/` now reports 0 `vitest`/`vite`/`esbuild`/`tinypool` advisories. |
