# ADR 0002: Hashed Refresh-Token Rotation & Cross-Tab Single-Flight Coordination

- **Status:** Implemented in Phase 1 (Pending Final Review)
- **Date:** 2026-12-05

## Context

Short-lived JWT access tokens (`HS256`) require seamless renewal without forcing frequent logins, while protecting against stolen refresh tokens being replayed silently. Additionally, multiple concurrent API requests or open browser tabs hitting `401` simultaneously can race and accidentally reuse an already-rotated token.

## Decision

1. Issue opaque refresh tokens stored strictly as SHA-256 hashes (`tokenHash`) in `RefreshToken` (`20261204191741_add_refresh_tokens`) grouped by `familyId`.
2. Rotate refresh tokens atomically on `POST /api/v1/auth/refresh`. If a revoked or previously rotated token is replayed, revoke the entire token `familyId` and log an `AuditLog` event (`REFRESH_TOKEN_REUSE_DETECTED`).
3. Coordinate frontend refreshes across concurrent requests (`inFlightRefresh` single-flight) and across browser tabs using `localStorage` + `BroadcastChannel("deskops-auth")` + `navigator.locks.request("deskops-auth-refresh-lock", ...)`, rechecking whether another tab already rotated the token before sending a refresh call.

## Consequences

- **Positive:** Prevents silent token theft replay and syncs login/logout state instantaneously across tabs without causing false-positive reuse revocations.
- **Trade-off:** Requires client clocks/tabs within the same browser profile to coordinate via Web Locks / `localStorage`, verified in `auth-refresh.test.ts` and `api-client.test.ts`.
