# ADR 0001: Multi-Tenant Composite Foreign Keys & Cross-Tenant 404 Semantics

- **Status:** Implemented in Phase 1 (Pending Final Review)
- **Date:** 2026-12-05

## Context

DeskOps serves multiple facilities management organisations inside one shared PostgreSQL database. Relying solely on application-level `WHERE` clauses creates risk of accidental cross-tenant references (e.g., attaching a Unit from Org B to a Ticket in Org A) or leaking existence across tenants.

## Decision

1. Include `organisationId` on every tenant-owned table and define composite unique keys (`@@unique([organisationId, id])`).
2. Enforce relational tenant integrity at the database level with composite foreign keys referencing `(organisationId, parentId)` across `Property`, `Unit`, `User`, `Skill`, `TechnicianProfile`, `Ticket`, `TicketEvent`, `TicketComment`, `Watcher`, and `Attachment`.
3. Scope every API lookup strictly by `res.locals.auth.organisationId` derived from the verified JWT, returning HTTP `404` for both non-existent and cross-tenant resource IDs so resource existence cannot be enumerated across organisations.

## Consequences

- **Positive:** Database constraints prevent cross-tenant linking bugs even under concurrent writes or direct SQL mistakes. Verified by PostgreSQL integration tests in `tenant-isolation.test.ts` and `lookups-metrics.test.ts`.
- **Trade-off:** Prisma migrations and fixture seeding require explicit `organisationId` propagation across composite relations.
