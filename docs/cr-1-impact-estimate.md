# Change Request CR-1: Duplicate Ticket Merge — Technical Design & Impact Estimate

**Project:** DeskOps – Phase 1 Ticketing Core  
**Related Requirement:** CR-1 (`docs/technical-design.md` §12, AC-1.4)  
**Status:** Design & impact estimate prepared; implementation blocked on teammate's watcher model (`TicketWatcher`)

---

## 1. Summary of Change Request

Allow authorised staff (`ADMIN` and `MANAGER`) to merge a duplicate ticket into an original (target) ticket within the same organisation. When merged:
1. The duplicate ticket is closed (`CLOSED`) and linked to the target ticket.
2. All comments (`TicketComment`, both `PUBLIC` and `INTERNAL`) on the duplicate ticket are transferred to the target ticket.
3. All watchers on the duplicate ticket are moved to the target ticket with deduplication so no user becomes a duplicate watcher.
4. Audit history (`TicketEvent`) is recorded atomically on both tickets.

---

## 2. Transactional Merge Design

1. **Authentication & RBAC:**
   - Middleware: `authenticate`, `requireRole(UserRole.ADMIN, UserRole.MANAGER)`.
   - `RESIDENT` and `TECHNICIAN` receive `403 Forbidden`.
   - Reject self-merge (`targetId === duplicateTicketId`) with `400 Bad Request`.
2. **Tenant Isolation & Deadlock-Safe Locking:**
   - Inside `prisma.$transaction`, sort `[targetId, duplicateTicketId]` lexicographically and acquire row locks (`SELECT id FROM "Ticket" WHERE "organisationId" = $1 AND id IN ($2, $3) ORDER BY id ASC FOR UPDATE`).
   - Load both tickets scoped by `organisationId: auth.organisationId`. If either is missing or belongs to another organisation, return `404 Ticket not found`.
3. **Precondition Validation:**
   - Reject if duplicate is already `CLOSED` or already merged (`mergedIntoTicketId !== null`) → `409 Conflict`.
   - Reject if target is `CLOSED` or already merged (`mergedIntoTicketId !== null`) → `400 Bad Request`.
4. **Atomic Updates Inside Transaction:**
   - **Duplicate Closure:** Conditional `tx.ticket.updateMany` (`where: { id: duplicateId, organisationId, status: duplicate.status, mergedIntoTicketId: null }`) setting `status: CLOSED`, `closedAt: now`, `mergedIntoTicketId: targetId`, `mergedById: auth.userId`, `mergedAt: now`. If `count !== 1`, return `409 Conflict`.
   - **Comment Transfer:** `tx.ticketComment.updateMany({ where: { organisationId, ticketId: duplicateId }, data: { ticketId: targetId } })`.
   - **Watcher Deduplication (Teammate Dependency):** Query existing watcher `userId`s on `targetId`, delete overlapping watcher rows on `duplicateId` to prevent `P2002` unique constraint errors, and update remaining duplicate watcher rows to `ticketId: targetId`.
   - **Audit Events:** Create `TicketEvent` on `duplicateId` (`fromStatus: duplicate.status`, `toStatus: CLOSED`, note referencing `targetId`) and an audit `TicketEvent` on `targetId` (`fromStatus: target.status`, `toStatus: target.status`, note referencing `duplicateId`).

---

## 3. Impact Estimate

| Area | Impact Description |
|---|---|
| **Affected Data (Prisma Schema & Migration)** | • Add `mergedIntoTicketId String?`, `mergedAt DateTime?`, `mergedById String?`, self-relation `"TicketMerge"` (`[organisationId, mergedIntoTicketId]` → `[organisationId, id]`), and index `@@index([organisationId, mergedIntoTicketId])` to `Ticket` in `backend/prisma/schema.prisma`.<br>• Requires teammate's watcher table (`TicketWatcher`) with composite organisation-scoped FKs and unique `(organisationId, ticketId, userId)` constraint.<br>• Generate one additive Prisma migration (`prisma migrate dev`). |
| **Affected API** | • Add `POST /api/v1/tickets/:id/merge` (`{ duplicateTicketId, note? }`) returning `200` with merge summary counts.<br>• No breaking changes to existing `/tickets`, `/assign`, `/status`, `/history`, or `/auth` contracts. |
| **Affected Interface (Frontend)** | • Add "Merge Duplicate" modal/action for `ADMIN` and `MANAGER` on the ticket detail page.<br>• Render "Merged into #target" indicator/link on closed duplicate tickets and disable edit/assign controls on merged duplicates. |
| **Testing** | • **Unit tests:** Role checks (`401`/`403`), self-merge (`400`), closed/merged precondition (`409`), cross-tenant (`404`).<br>• **PostgreSQL integration tests:** Cross-tenant merge failure (`404`, zero DB changes), comment transfer (`PUBLIC` + `INTERNAL`), watcher deduplication without `P2002`, concurrent merge race/deadlock prevention (`200` + `409`), and transaction rollback on error. |
| **Estimated Effort** | • Schema & migration: **0.5 day**<br>• Merge route/service & row locking: **1.0 day**<br>• Unit + PostgreSQL integration tests: **1.0 day**<br>• Frontend UI & OpenAPI/release notes: **1.5 days**<br>**Total:** ~**2.5 engineering days** (backend, post-watcher model) / ~**4.0 engineering days** (end-to-end). |
| **Risks & Mitigations** | • **Deadlocks on concurrent bidirectional merges (`A→B` and `B→A`):** Mitigated by deterministic sorted-ID `FOR UPDATE` locking.<br>• **Unique-constraint collision (`P2002`) on overlapping watchers:** Mitigated by deleting overlapping duplicate watchers inside the locked transaction before moving remaining watchers.<br>• **Teammate schema dependency:** Watcher model name, field names, and unique constraint must be confirmed before implementing watcher deduplication. |
