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

### Earlier verification results

The [submission checklist](submission-checklist.md) records the December 6 candidate results, including two failing Frostmere cases.

- **Backend Unit Tests + Coverage:** 19 test files, **172/172 passed** (`68.53%` statements, `72.41%` lines across all non-script/non-worker files; route & service suites heavily covered alongside PostgreSQL integration suites).
- **Backend PostgreSQL + Live S3 + Redis + Poppler Integration Tests:** 15 test files, **44/44 passed, 0 skipped** (including tenant isolation, 20-way concurrent assignment, CR-1 rollback, email webhook, Socket.io room visibility, PNG/JPEG/PDF live thumbnails, spoofed MIME rejection, worker retries + DLQ replay recovery, worker crash recovery, and >100-ticket DB metrics).
- **Frontend Build & Unit Tests:** `tsc -b && vite build` passed; 7 test files, **18/18 passed** (permissions, single-flight + cross-tab refresh/logout sync, Ticket UI, Admin/Tech UI, SearchableSelect & metrics UI).
- **Playwright E2E Suite:** Passed end-to-end against compiled backend + Vite preview + live S3 + attachment worker (full multi-role lifecycle, searchable dropdowns, live attachment PNG upload/thumbnail/download, cross-tenant `404` isolation, role restrictions, Socket.io live updates, CR-1 merge, Admin console).
- **Lighthouse (Built Preview):**
  - `/login`: Perf `96`, A11y `100`, Best Practices `100`, SEO `100`
  - `/dashboard`: Perf `100`, A11y `100`, Best Practices `100`, SEO `100`
  - `/tickets`: Perf `100`, A11y `100`, Best Practices `100`, SEO `100`
  - `/tickets/:id`: Perf `93`, A11y `100`, Best Practices `100`, SEO `100`

---

## 4. Known Issues & Items Pending Mentor Confirmation

1. **FR-1.08 closure.** The status and duplicate-merge endpoints both return 200 without a follow-up temperature comment on the ticket being closed. The December 6 release checks cover both paths. The module owner must enforce the rule in each transaction before release.
2. **Provisional Reopen Window Policy:** Implemented with `TICKET_REOPEN_WINDOW_HOURS=72` permitting `RESOLVED → IN_PROGRESS` for `ADMIN`, `MANAGER`, and creator `RESIDENT` (pending final mentor confirmation).
3. **Deferred Dependency Major Upgrades:** `npm audit` flags major/transitive advisories (`prisma@7`, `sharp@0.35.6`, `react-router@7`, frontend `vitest@5`, `zod@4`). Mitigations are documented in [runbook.md](runbook.md); breaking upgrades were deferred per safe dependency policy.
