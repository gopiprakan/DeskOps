# ADR 0004: Post-Commit Socket.io Room Isolation & Public/Internal Visibility Filtering

- **Status:** Implemented in Phase 1 (Pending Final Review)
- **Date:** 2026-12-05

## Context

FR-1.06 requires real-time ticket and comment updates without leaking staff-only `INTERNAL` comments to residents or leaking ticket activity across tenant organisations.

## Decision

1. Authenticate every Socket.io handshake with `JWT_ACCESS_SECRET` (`HS256`) before registering connections.
2. Partition socket rooms strictly by tenant: `org:<orgId>:user:<userId>`, `org:<orgId>:staff` (`ADMIN`/`MANAGER`), `org:<orgId>:ticket:<ticketId>:public`, and `org:<orgId>:ticket:<ticketId>:internal` (strictly excluding `RESIDENT`).
3. Authorize `ticket:join` against live DB ticket access rules, evict stale ticket-room memberships on ticket reassignment or status transitions, and emit Socket.io events strictly **after** PostgreSQL transactions commit. Route `INTERNAL` comment events exclusively to staff/internal rooms and the assigned technician's user room.

## Consequences

- **Positive:** Guarantees that rolled-back transactions never trigger phantom UI notifications and residents can never subscribe to internal technician/manager notes.
- **Trade-off:** Multi-instance horizontal scaling in Phase 2 will require attaching `@socket.io/redis-adapter` on the existing Redis instance.
