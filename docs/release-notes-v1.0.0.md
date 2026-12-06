# DeskOps Phase 1 Release Notes — `v1.0.0` (Release Candidate)

**Release Date:** December 2026  
**Branch:** `integration/phase1-release-verification`
**Scope:** DeskOps Phase 1 — Ticketing Core

---

## 1. Highlights & Implemented Requirements

### Functional Requirements
- **FR-1.01 Multi-Tenant Organisation Model & RBAC:** Tenant-isolated `Organisation`, `Property`, `Unit`, `User`, `Resident`, and `TechnicianProfile` models backed by composite foreign keys and strict `organisationId` query scoping (`404` on cross-tenant lookups). Supports `ADMIN`, `MANAGER`, `TECHNICIAN`, and `RESIDENT` roles, plus searchable lookup APIs (`/api/v1/properties`, `/api/v1/units`, `/api/v1/technicians`).
- **FR-1.02 Ticket Lifecycle & Concurrency-Safe Assignment:** Enforced workflow transitions (`NEW → TRIAGED → ASSIGNED → IN_PROGRESS ↔ ON_HOLD → RESOLVED → CLOSED`), configurable reopen window (`TICKET_REOPEN_WINDOW_HOURS=72`, pending mentor confirmation), atomic assignment checking availability + property coverage + required skill (`P2002` / conditional-write safe under 20 concurrent attempts), and database-aggregated dashboard metrics (`/api/v1/tickets/metrics`).
- **FR-1.03 Ticket History:** Immutable chronological `TicketEvent` creation inside the same DB transaction as every ticket creation, assignment, transition, reopen, and merge, exposed via `GET /api/v1/tickets/:id/history`.
- **FR-1.04 Private S3 Attachments & Thumbnail Pipeline:** Presigned S3 upload initiation, server-side magic-byte/MIME/size verification, BullMQ worker generating 320px JPEG thumbnails (`sharp` for PNG/JPEG, `pdftoppm` for PDF first page), retries + DLQ (`attachments-dlq`), and short-lived presigned download URLs.
- **FR-1.05 Email-to-Ticket:** Signed inbound webhook (`POST /api/v1/email/inbound` with `x-email-signature` HMAC-SHA256) and authenticated staff mock adapter (`POST /api/v1/email/mock`), deduplicated via `InboundEmailMessage` and threaded onto existing tickets using verified reply tokens (`[Ref: DESKOPS-<ticketId>-<hex>]`).
- **FR-1.06 Real-Time Updates:** Authenticated Socket.io server pushing post-commit `ticket:created`, `ticket:assigned`, `ticket:status_updated`, `comment:created`, and `ticket:merged` updates strictly to authorized tenant, staff, user, public, and internal rooms.
- **FR-1.07 Comments & Watchers:** `PUBLIC` and `INTERNAL` comment visibility isolation (never leaking `INTERNAL` comments to residents over HTTP or WebSockets) plus ticket watcher subscribe/unsubscribe endpoints.
- **FR-1.08 Frostmere Temperature-Controlled Closure:** Temperature-controlled tickets require `temperatureZone` and `temperatureReading` on creation (`20261204120000_integrate_watchers_and_temperature`), and require a staff-submitted follow-up comment (`isFollowUpCheck: true` with non-null `temperatureReading`, `20261206152039_add_follow_up_temperature_check`) checked transactionally (`hasRequiredTemperatureCheck`) before closing via `PATCH /api/v1/tickets/:id/status` or `POST /api/v1/tickets/:id/merge` (`temperature-closure.ts`).
- **CR-1 Duplicate Ticket Merge:** Atomic merge transaction (`POST /api/v1/tickets/:id/merge`) closing duplicates (`mergedIntoTicketId`, DB triggers guarding closed duplicates from new writes), transferring comments, deduplicating watchers, recording events/audit logs, and triggering Socket.io eviction/broadcasts.

### Non-Functional Requirements
- **NFR-01 Tenancy & NFR-02 Access Control:** Composite FKs, strict `requireRole` + ownership enforcement, automated permitted/denied/cross-tenant tests.
- **NFR-03 Data Integrity:** Transactional state transitions + events, 20-request concurrency assignment test, rollback tests on `TicketEvent` failure.
- **NFR-04 API Standards:** Consistent `{ message, error: { code, message, requestId, details? } }` error envelopes, `X-Request-Id` propagation, Zod validation, cursor pagination (`createdAt` + `id`), tenant-scoped `Idempotency-Key` protection, and interactive Swagger UI at `/docs`.
- **NFR-05 Usability & Performance:** Searchable Property → Unit & Eligible-Technician dropdowns, aggregated dashboard counts beyond 100 tickets, and Lighthouse `100` Accessibility / `100` Best Practices / `100` SEO / `93–100` Performance across `/login`, `/dashboard`, `/tickets`, and `/tickets/:id`.
- **NFR-06, NFR-07, NFR-08, NFR-09:** Refresh-token SHA-256 rotation & reuse family revocation (`localStorage` + `BroadcastChannel` + `navigator.locks` cross-tab coordination), Helmet + CORS allow-list, Pino redacted JSON logs + Sentry instrumentation, Admin failed-job inspection/DLQ replay, and immutable `AuditLog` inspection.

---

## 2. CR-1 Duplicate Ticket Merge Impact Estimate Summary

Detailed analysis in [cr-1-impact-estimate.md](cr-1-impact-estimate.md) & [cr-1-implementation.md](cr-1-implementation.md):
- **Database Impact:** Migration `20261204140000_add_ticket_merge` adding `mergedIntoTicketId`, `mergedAt`, `mergedById` and PostgreSQL immutability guard triggers on merged duplicate tickets.
- **API & UI Impact:** `POST /api/v1/tickets/:id/merge` (`ADMIN`/`MANAGER` only) + UI merge panel on `TicketDetailPage` with confirmation/banner redirect from merged duplicates.
- **Verified Effort & Risks:** Completed cleanly without regressions across comments, watchers, email replies, and attachments (`ticket-merge.test.ts`).

---

## 3. Verification

The [December 6 Lighthouse report](lighthouse-phase1.md) records desktop scores and timing metrics from the built preview. All four routes achieved 100 performance. Ticket-list accessibility was 96 and the other three pages scored 100.

### Verified Backend & Release Verification Results (`integration/phase1-release-verification`)

The [submission checklist](submission-checklist.md) records the verified December 6 release candidate results across all 11 Prisma migrations (`database: up`), middleware-enforced tenant query scoping (`AsyncLocalStorage` + Prisma `$extends`), and complete OpenAPI paths:

- **Backend Build & Unit Tests + Coverage:** `tsc` passed cleanly; **20/20 test files, 178/178 passed** (**67.97% Statements / 71.66% Lines** overall; **73.95% Statements / 79.24% Lines** across `src/services/**`; **100%** on `temperature-closure.ts`).
- **Backend PostgreSQL + Live S3 + Redis + Poppler Integration Tests:** **16/16 test files, 50/50 passed, 0 skipped** — including hardened middleware-enforced tenant isolation across reads, unique lookups, nested `include`s, single/bulk writes (`update`, `delete`, `upsert`, `updateMany`, `deleteMany`), interactive `$transaction`, unauthenticated reads, and concurrent async contexts (`tenant-isolation.test.ts`), all 5 Frostmere closure cases (`frostmere-closure.test.ts`), 20-way concurrent assignment, CR-1 rollback, email webhook, Socket.io visibility, PNG/JPEG/PDF live thumbnails with `sharp@^0.35.6`, spoofed MIME `422`, worker retries + DLQ replay, worker crash recovery, and `>100`-ticket DB metrics.
- **Live Backend Endpoints Probed (latest release candidate):** `/health`, `/ready`, `/api/v1/health`, `/api/v1/ready`, `/docs/openapi.json`, and `/docs/` all returned HTTP `200`.
- **Dependency Security & Teammate PR Audit:** Upgraded `sharp` to `^0.35.6`, resolving all 3 production `sharp` parser advisories cleanly (`npm audit --omit=dev` now reports 0 `sharp` advisories); verified remaining `prisma@6.19.3` transitive CLI advisories (`deepmerge-ts` `GHSA-ggr8-5vv4-36mx`, `effect` `GHSA-7589-6fvf-x4pw`, fixed only in breaking `prisma@7.10.1`) and non-runtime frontend advisories are triaged in [runbook.md](runbook.md); verified PR #8 (`7220212`) and PR #10 (`21c4515`) contain zero unmerged changes missing from `integration/phase1-release-verification`.
- **Frontend Build, Unit Tests & Playwright E2E (recorded at `7220212` and verified with FR-1.08 follow-up UI check on `0f8fe6c`):** `tsc -b && vite build` passed; 7 test files, **18/18 passed**; Playwright E2E passed end-to-end.
- **Lighthouse (Built Preview):**
  - `/login`: Perf `96`, A11y `100`, Best Practices `100`, SEO `100`
  - `/dashboard`: Perf `100`, A11y `100`, Best Practices `100`, SEO `100`
  - `/tickets`: Perf `100`, A11y `100`, Best Practices `100`, SEO `100`
  - `/tickets/:id`: Perf `93`, A11y `100`, Best Practices `100`, SEO `100`

---

## 4. Remaining Deployment & Submission Blockers

1. **PR Review, Main Merge, CI Verification & Release Tag (`v1.0.0`):** Confirm GitHub Actions passes on the latest `integration/phase1-release-verification` commit, obtain teammate approval to merge PR #9 into `main` (and enable branch protection on `main`), then verify version-tag CI on `v1.0.0`.
2. **External Render Staging & Production Deployment (Keyur):** Provision S3/R2 bucket CORS + credentials, managed Redis/PostgreSQL, `CORS_ORIGIN`, `VITE_API_BASE_URL`, `SENTRY_DSN`, run non-destructive `npx prisma migrate status` + backup + `npx prisma migrate deploy`, and capture live deployment smoke evidence across all four roles.
3. **Original Phase 1 Requirements PDF Cross-Check & Mentor Sign-Off:** Complete final cross-check against the original DeskOps Phase 1 Requirements PDF (awaiting PDF file upload), confirm provisional `TICKET_REOPEN_WINDOW_HOURS=72`, final role closure matrix, ADRs `0001–0005`, and upload LogicVeda portal URLs, role credentials, demo/feedback videos, and individual contribution statements before **December 7, 2026 (11:59 p.m. IST)**.
4. **Deferred Dependency Major Upgrades:** `sharp@^0.35.6` is already patched cleanly; breaking major upgrades for remaining transitive advisories (`prisma@7.10.1` for `@prisma/config`, plus frontend `react-router@7`, `vitest@5`, `zod@4`) are documented in [runbook.md](runbook.md) and deferred pending mentor/Phase-2 approval.
