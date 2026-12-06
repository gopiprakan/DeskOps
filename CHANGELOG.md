# Changelog

All notable project changes will be documented here.

## [1.0.0-rc.1] - 2026-12-05

### Added
- **Multi-Tenant Ticketing Core:** PostgreSQL/Prisma schema across 10 migrations with composite tenant foreign keys, lifecycle timestamps, and immutable `TicketEvent` timeline.
- **Technician Skills & Property Coverage:** Protected skills directory (`POST/GET /api/v1/skills`), technician skill/coverage assignment, eligibility enforcement on ticket assignment, and searchable lookup APIs (`/api/v1/properties`, `/api/v1/units`, `/api/v1/technicians`).
- **Comments, Watchers & Real-Time Updates:** `PUBLIC` vs `INTERNAL` comments, watcher subscriptions, and authenticated post-commit Socket.io rooms (`FR-1.06`, `FR-1.07`).
- **Private S3 Attachments & Background Worker:** Presigned S3 uploads, magic-byte validation, BullMQ thumbnail worker (`sharp` + `pdftoppm`), exponential retries, dead-letter queue (`attachments-dlq`), and Admin replay API (`NFR-06`).
- **Email-to-Ticket (`FR-1.05`):** HMAC-SHA256 inbound email webhook, reply-token threading, duplicate message ID idempotency, and mock endpoint.
- **CR-1 Duplicate Ticket Merge:** Transactional merge closing duplicates cleanly, transferring comments, deduplicating watchers, and emitting audit/event records.
- **API Standards & Security (`NFR-04`, `NFR-07`, `NFR-08`, `NFR-09`):** Consistent `{ message, error: { code, message, requestId } }` responses, cursor pagination, tenant-scoped `Idempotency-Key` protection, SHA-256 refresh-token rotation with reuse detection, Pino JSON redaction, Sentry, OpenAPI `/docs`, and `AuditLog`.
- **Frontend SPA (`frontend/`):** React 18 + Vite + Tailwind + TanStack Query + Socket.io Client app with role-based dashboards, DB-aggregated metrics (`/api/v1/tickets/metrics`), searchable Property/Unit/Eligible-Technician dropdowns, cross-tab `BroadcastChannel`/`Web Locks` session coordination, and Playwright E2E suite.
- **Delivery & Documentation:** Updated `.github/workflows/ci.yml` (backend coverage, live S3/Redis/Postgres integration, frontend build/unit/Playwright E2E), `render.yaml`, ADRs `0001–0005`, operational runbook, Postman collection, and release notes.

### Release blockers
- FR-1.08 acceptance tests detect missing follow-up checks in status and merge transactions.
- Final sign-off on provisional `TICKET_REOPEN_WINDOW_HOURS=72` reopen policy and ADR acceptance status.
