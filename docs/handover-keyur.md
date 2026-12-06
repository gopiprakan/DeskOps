# DeskOps Phase 1 — Deployment & Operations Handover for Keyur

**Target Integration Branch:** `integration/final-project`  
**Target PR Base:** `main` (pending teammate approval — do **not** auto-merge or deploy before sign-off)

---

## 1. Branch & Codebase State

- `integration/final-project` is the consolidated Phase 1 branch containing all backend API, Prisma migrations (`10` total), BullMQ attachment worker, React 18 frontend, CI workflows, ADRs, runbook, OpenAPI spec, Postman collection, and Render deployment blueprint.
- Git ancestry checks confirm all historical branches are merged into `integration/final-project` except `origin/annie-file-attachments`, whose sole JPEG thumbnail test commit (`f720259`) was cherry-picked as `96d3185` with zero remaining diff on `backend/tests/integration/attachments-live.test.ts`.
- Keep local untracked `DeskOps/` untouched/uncommitted; do **not** run destructive git clean or database reset commands.

---

## 2. Open Blockers Requiring Confirmation Before Production Release

1. **FR-1.08 Client-Specific Closure Rule:** Provisional fields (`isTemperatureControlled`, `temperatureZone`, `temperatureReading`) and optional comment temperature readings are implemented and validated, **but the exact temperature-controlled ticket closure rule requires mentor confirmation**. Do not ship production SLA/closure guarantees until confirmed and tested.
2. **Provisional Reopen Policy (`TICKET_REOPEN_WINDOW_HOURS=72`):** Currently allows `RESOLVED -> IN_PROGRESS` for `ADMIN`, `MANAGER`, and creator `RESIDENT` within 72 hours (with `TECHNICIAN` denied); pending mentor sign-off alongside ADRs in [docs/adr/README.md](adr/README.md).
3. **Render Hosting Plan Limits (`render.yaml`):**
   - `deskops-staging-worker` uses `runtime: docker` ([backend/Dockerfile.worker](../backend/Dockerfile.worker), including `poppler-utils` for PDF thumbnails) and requires at least Render `starter` plan because Render does not offer free background workers.
   - `deskops-staging-api` (`free` tier sleeps on inactivity, interrupting idle Socket.io connections) and `deskops-staging-db` (`free` Postgres expires after 30 days) should be upgraded for sustained QA or production.

---

## 3. Step-by-Step Staging Preparation (Do Not Deploy Unapproved)

### A. Review & Merge PR to `main`
1. Verify all CI jobs pass in GitHub Actions ([.github/workflows/ci.yml](../.github/workflows/ci.yml)):
   - `foundation-checks`
   - `backend-checks` (fresh `prisma migrate deploy`, upgrade check, unit coverage, live Moto S3 + Redis + Poppler integration suite)
   - `frontend-checks` (build, Vitest unit tests, Playwright E2E)
2. Collect teammate approval on the Pull Request `integration/final-project -> main`.

### B. Configure Private Object Storage (AWS S3 or Cloudflare R2)
1. Create a private bucket (Block Public Access **enabled**).
2. Configure Bucket CORS allowing browser presigned `PUT`/`GET`/`HEAD` requests from the deployed frontend origin (see exact JSON rule in [infra/README.md](../infra/README.md#L33-L45)).

### C. Provision Render Blueprint (`render.yaml`)
1. Import [render.yaml](../render.yaml) in Render Blueprints (without triggering production deploy yet).
2. Supply required external environment variables (`sync: false`):
   - **API & Worker:** `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `SENTRY_DSN`
   - **API only:** `CORS_ORIGIN` = exact `deskops-staging-web` origin (no trailing slash, e.g. `https://deskops-staging-web.onrender.com`) so HTTP CORS and Socket.io handshakes succeed
   - **Frontend (`deskops-staging-web`):** `VITE_API_BASE_URL` = exact `deskops-staging-api` URL (no trailing slash), `VITE_SENTRY_DSN`
   - Note: `npm ci --include=dev` is configured in `render.yaml` so TypeScript/Vite build even with `NODE_ENV=production` present.

### D. Non-Destructive Database Migration Preflight
Before applying migrations to any existing staging/shared database:
1. Run read-only `npx prisma migrate status` against `DATABASE_URL` to confirm `_prisma_migrations` has no drift.
2. Capture a pre-deploy logical backup (`pg_dump -Fc`) outside the Git workspace.
3. Apply forward migrations with `npx prisma migrate deploy` (never `prisma migrate reset`).
4. Verify `/health` (`200`), `/ready` (`200`, `database: up`), `/docs` (Swagger UI), login/refresh rotation, Socket.io connection indicator, and an image/PDF attachment upload → worker thumbnail → download cycle.

---

## 4. Operational References

- **Runbook (Rollback, Secret Rotation, Backups, DLQ Replay, `npm audit` triage):** [docs/runbook.md](runbook.md)
- **Technical Design & Permission Matrix:** [docs/technical-design.md](technical-design.md)
- **Release Notes & Test Metrics:** [docs/release-notes-v1.0.0.md](release-notes-v1.0.0.md)
- **OpenAPI & Postman Collection:** [docs/openapi.json](openapi.json) · [docs/postman/deskops-phase1.postman_collection.json](postman/deskops-phase1.postman_collection.json)
