# ADR 0005: Tenant-Scoped Idempotency Keys, Cursor Pagination & Consistent Error Envelope

- **Status:** Implemented in Phase 1 (Pending Final Review)
- **Date:** 2026-12-05

## Context

Retrying `POST` operations (ticket creation, comments, merges, attachment initiation, skill assignments, admin job replay) under unreliable networks can create duplicate records if unsupported by server-side idempotency. Offset pagination degrades and shifts rows under live updates.

## Decision

1. Propagate `X-Request-Id` across every request, Pino log entry, and error response (`{ message, error: { code, message, requestId, details? } }`).
2. Persist tenant-scoped `IdempotencyRecord` rows keyed by `(organisationId, method, path, key)` with SHA-256 request body hashing (`20261204190345_add_idempotency_records`), handling concurrent duplicate bursts with `409 IDEMPOTENCY_IN_PROGRESS` and payload mismatches with `422 IDEMPOTENCY_KEY_REUSE_MISMATCH`.
3. Implement deterministic base64url cursor pagination (`createdAt` + `id` tie-breaker) on ticket listings (`GET /api/v1/tickets`) and audit logs (`GET /api/v1/admin/audit-logs`), alongside dedicated DB-aggregated `GET /api/v1/tickets/metrics` so dashboards never truncate beyond 100 rows.

## Consequences

- **Positive:** Safe client retries and consistent diagnostics across UI and API logs.
- **Trade-off:** Clients wishing to retry mutations must send unique per-operation `Idempotency-Key` headers (handled via `crypto.randomUUID()` in frontend mutations).
