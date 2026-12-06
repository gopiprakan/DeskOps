# DeskOps Phase 1 — Deployment & Operations Handover for Keyur

**Target Release Integration Branch:** `integration/phase1-release-verification`  
**Target PR Base:** `main` (pending teammate approval — do **not** auto-merge or deploy before sign-off)

---

## 1. Branch & Codebase State

- `integration/phase1-release-verification` is the final consolidated Phase 1 release branch containing all backend APIs, Prisma migrations (**11** total, including `20261206152039_add_follow_up_temperature_check`), FR-1.08 Frostmere follow-up closure enforcement, BullMQ attachment worker, React 18 frontend, CI/release workflows, ADRs, runbook, OpenAPI spec, Postman collection, and Render staging/production blueprints ([render.yaml](../render.yaml) & [render.production.yaml](../render.production.yaml)).
- Git ancestry checks confirm **all** remote branches (including `origin/annie-file-attachments`, `origin/feat/fr104-attachments`, `origin/feat/frostmere-temperature-closure`, `origin/fix/frontend-ci`, `origin/integration/final-project`, and `origin/main`) are ancestors of `integration/phase1-release-verification`.
- Keep local untracked `DeskOps/` untouched/uncommitted; do **not** run destructive git clean or database reset commands.

---

## 2. Open Blockers & Policy Notes Before Production Release

1. **FR-1.08 Frostmere Closure (Implemented — Deployed Smoke Check Pending):** Staff follow-up temperature comment checks (`isFollowUpCheck: true` + reading) are now enforced atomically on both `PATCH /api/v1/tickets/:id/status` (`CLOSED`) and `POST /api/v1/tickets/:id/merge` (`609f605`, `0a2f2c0`, `0f8fe6c`) and pass all 5 integration tests in `frostmere-closure.test.ts` plus Playwright E2E. Verify the live flow against the deployed Render environment once live.
2. **Provisional Reopen Policy (`TICKET_REOPEN_WINDOW_HOURS=72`):** Currently allows `RESOLVED -> IN_PROGRESS` for `ADMIN`, `MANAGER`, and creator `RESIDENT` within 72 hours (with `TECHNICIAN` denied); pending mentor sign-off alongside role-matrix closure edge alignment and ADRs in [docs/adr/README.md](adr/README.md).
3. **Render Hosting Blueprints (`render.yaml` Staging & `render.production.yaml` Production):**
   - Production uses [render.production.yaml](../render.production.yaml) with `autoDeployTrigger: "off"`, `branch: main`, `starter` tier for `deskops-production-api` (keeps Socket.io active without free-tier sleep) and `deskops-production-worker` (`Dockerfile.worker` with `poppler-utils` for PDF thumbnails), `preDeployCommand: npx prisma migrate deploy`, and `static` `deskops-production-web`.
   - Staging uses [render.yaml](../render.yaml), where `deskops-staging-worker` still requires at least Render `starter` (no free worker tier) and `free` API/Postgres plans have inactivity sleep / 30-day expiry limits.

---

## 3. Step-by-Step Staging Preparation (Do Not Deploy Unapproved)

### A. Review & Merge PR to `main`
1. Verify all CI jobs pass in GitHub Actions ([.github/workflows/ci.yml](../.github/workflows/ci.yml)):
   - `foundation-checks`
   - `backend-checks` (fresh `prisma migrate deploy`, upgrade check, unit coverage, live Moto S3 + Redis + Poppler integration suite)
   - `frontend-checks` (build, Vitest unit tests, Playwright E2E)
2. Collect teammate approval on the Pull Request `integration/phase1-release-verification -> main`, then tag `v1.0.0` only after final CI/release checks pass.

### B. Configure Private Object Storage (AWS S3 or Cloudflare R2)
1. Create a private bucket (Block Public Access **enabled**).
2. Configure Bucket CORS allowing browser presigned `PUT`/`GET`/`HEAD` requests from the deployed frontend origin (see exact JSON rule in [infra/README.md](../infra/README.md#L33-L45)).

### C. Provision Render Blueprint (`render.yaml` / `render.production.yaml`)
1. Import [render.yaml](../render.yaml) for staging or [render.production.yaml](../render.production.yaml) for production (`autoDeployTrigger: "off"`, deploy manually after approval).
2. Supply required external environment variables (`sync: false`):
   - **Production API (`deskops-production-api`):** `DATABASE_URL`, `REDIS_URL`, `CORS_ORIGIN`, `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `SENTRY_DSN` (shared cleanly via `fromService` by `deskops-production-worker`)
   - **API only:** `CORS_ORIGIN` = exact frontend origin (no trailing slash, e.g. `https://deskops-production-web.onrender.com`) so HTTP CORS and Socket.io handshakes succeed
   - **Frontend (`deskops-staging-web` / `deskops-production-web`):** `VITE_API_BASE_URL` = exact API URL (no trailing slash), `VITE_SENTRY_DSN`
   - Note: `npm ci --include=dev` is configured so TypeScript/Vite build even with `NODE_ENV=production` present.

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
