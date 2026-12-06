# DeskOps – Technical Design Document

**Project:** DeskOps – Service Desk Platform with an SLA Engine  
**Phase:** Phase 1 – Ticketing Core  
**Document ID:** LV-WD-DESKOPS-P1  
**Version:** 0.2 – Draft for mentor review  
**Prepared by:** [Gopiprakan]  
**Date:** 14 November 2026  
**Status:** Pending mentor review and approval; see the submission checklist for outstanding ownership and Frostmere verification

---

## 1. Project Overview

DeskOps is a multi-tenant service desk platform designed to manage maintenance requests for facilities management companies.

Currently, maintenance requests may arrive through WhatsApp, phone calls and email. This makes it difficult to track requests, assignments and overdue work.

The purpose of DeskOps is to provide a centralized platform where residents can raise maintenance tickets and technicians can manage and resolve them. Every important ticket activity will be recorded.

## 2. Project Objectives

- Provide a centralized maintenance ticketing system.
- Allow residents to create and track maintenance requests.
- Allow staff to assign tickets to technicians.
- Maintain ticket status and activity history.
- Support multiple facilities organisations with tenant isolation.
- Provide real-time ticket updates.
- Support email-based ticket creation and attachments.

## 3. Project Scope

### 3.1 Included in Phase 1

- Organisation, property and unit management.
- User authentication and role-based access.
- Ticket creation and management.
- Ticket lifecycle and history.
- Technician assignment.
- Comments and attachments.
- Email-to-ticket integration.
- Real-time updates.
- Duplicate ticket merging (CR-1).
- Client-specific requirement (pending confirmation).

### 3.2 Out of Scope

- Maintenance-fee billing.
- Visitor management.
- Native mobile applications.

## 4. Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite |
| UI styling | Tailwind CSS |
| Data fetching | TanStack Query |
| Forms and validation | React Hook Form, Zod |
| Backend | Node.js 22, TypeScript, Express |
| API documentation | Swagger / OpenAPI |
| Database | PostgreSQL |
| Database ORM | Prisma |
| Cache and queue support | Redis / Upstash |
| Background jobs | BullMQ |
| Real-time communication | Socket.io |
| File storage | Cloudflare R2 or AWS S3 |
| Testing | Vitest, Supertest, Playwright |
| Deployment | Docker, GitHub Actions, Render |
| Logging and monitoring | Pino, Sentry |

## 5. System Architecture

The application will use a frontend-backend architecture.

1. The React frontend provides interfaces for residents and staff.
2. The backend API handles authentication, validation, permissions and business logic.
3. Prisma communicates with the PostgreSQL database.
4. Middleware checks the user's organisation before accessing tenant-specific records.
5. Redis and BullMQ handle background jobs.
6. Socket.io sends ticket updates to other signed-in users.
7. S3-compatible storage handles attachments using presigned upload URLs.

### Request flow

User → React Frontend → Express API → Middleware → Service Layer → Repository Layer → PostgreSQL

Background jobs will be processed separately by BullMQ workers.

## 6. Initial Database Design

The following entities are proposed for the initial database design.

| Entity | Purpose |
|---|---|
| Organisation | Stores facilities company information |
| Property | Stores properties belonging to an organisation |
| Unit | Stores residential or office units |
| User | Stores user account information |
| TechnicianProfile | Stores technician skills and coverage |
| Ticket | Stores maintenance requests |
| TicketEvent | Stores ticket status changes and history |
| Comment | Stores internal and public comments |
| Attachment | Stores uploaded file information |
| Watcher | Stores users following a ticket |
| Assignment | Stores technician assignment information |

**Tenant isolation:** Every database table must carry `organisationId`. Database queries must be scoped through middleware, not by relying on developers to remember manual filtering.

Final relationships, constraints and indexes will be confirmed during implementation.

## 7. Ticket Lifecycle

Tickets must follow the required lifecycle:

`New → Triaged → Assigned → In Progress → On Hold → Resolved → Closed`

The backend will validate every status transition. Illegal transitions will be rejected.

Every transition will create a ticket history event containing:

- Ticket ID
- Previous status
- New status
- Actor
- Timestamp

Reopening will be supported within a configurable time window.

## 8. API Design

All APIs will use the version prefix `/api/v1`.

Proposed endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/auth/login | User login (issues access + rotated refresh token) |
| POST | /api/v1/auth/refresh | Rotate refresh token and issue new token pair |
| POST | /api/v1/auth/logout | Revoke refresh token or all user sessions |
| GET | /api/v1/auth/me | Get authenticated user claims |
| GET | /api/v1/tickets | List tickets (stable cursor pagination) |
| GET | /api/v1/tickets/metrics | Database-aggregated ticket metrics scoped to caller role & tenant |
| POST | /api/v1/tickets | Create a ticket |
| GET | /api/v1/tickets/:id | Get ticket details |
| PATCH | /api/v1/tickets/:id/status | Change ticket status |
| PATCH | /api/v1/tickets/:id/assign | Assign a technician |
| GET | /api/v1/tickets/:id/history | View ticket history |
| GET | /api/v1/properties | Search tenant-scoped properties (`?search=`) |
| GET | /api/v1/units | Search tenant-scoped units filtered by `?propertyId=` and `?search=` |
| GET | /api/v1/technicians | Search tenant technicians with `?eligibleForTicketId=` filtering (`ADMIN`, `MANAGER`) |
| POST | /api/v1/skills | Create an organisation skill (`ADMIN`, `MANAGER`) |
| GET | /api/v1/skills | List organisation skills |
| GET | /api/v1/technicians/:userId | View technician profile, skills and property coverage |
| POST | /api/v1/technicians/:userId/skills | Assign a skill to a technician (`ADMIN`, `MANAGER`) |
| DELETE | /api/v1/technicians/:userId/skills/:skillId | Remove a skill from a technician (`ADMIN`, `MANAGER`) |
| POST | /api/v1/technicians/:userId/coverage | Assign property coverage (`ADMIN`, `MANAGER`) |
| DELETE | /api/v1/technicians/:userId/coverage/:propertyId | Remove property coverage (`ADMIN`, `MANAGER`) |
| POST | /api/v1/tickets/:id/comments | Add a comment |
| POST | /api/v1/tickets/:id/merge | Merge duplicate ticket into target (`ADMIN`, `MANAGER`) |
| POST | /api/v1/tickets/:id/attachments | Request an upload URL |
| POST | /api/v1/email/inbound | Inbound email webhook (`x-email-signature` HMAC-SHA256) |
| POST | /api/v1/email/mock | Mock inbound email adapter (`ADMIN`, `MANAGER`) |
| GET | /api/v1/admin/queues/failed | Inspect tenant-scoped failed BullMQ jobs (`ADMIN`) |
| POST | /api/v1/admin/queues/:queueName/jobs/:jobId/replay | Controlled failed-job replay with audit log (`ADMIN`) |
| GET | /api/v1/admin/audit-logs | Paginated tenant administrative audit log view (`ADMIN`) |

All request inputs will be validated using Zod. APIs will use a consistent error response format, cursor pagination and idempotency keys for create operations.

OpenAPI documentation will be available at `/docs`.

## 9. Roles and Permissions

The following is a proposed initial permission model, subject to mentor review.

| Role | Main permissions |
|---|---|
| Resident | Create tickets, view own tickets, add public comments |
| Technician | View assigned tickets, update permitted statuses, add comments |
| Admin / Staff | Manage tickets, assign technicians, view and manage organisation records |

Internal comments must only be visible to staff. Public comments may be visible to residents.

Access will be enforced by backend authorization checks, not only by hiding frontend controls.

## 10. Functional Requirements Coverage

| Requirement | Design approach |
|---|---|
| FR-1.01 Organisation model | Organisation, property, unit and user entities |
| FR-1.02 Ticket lifecycle | Backend state-machine validation |
| FR-1.03 Ticket history | TicketEvent records |
| FR-1.04 Attachments | Presigned uploads, file checks and thumbnail worker |
| FR-1.05 Email-to-ticket | Inbound email webhook or compatible mock endpoint |
| FR-1.06 Real-time updates | Socket.io |
| FR-1.07 Comments | Internal and public comment visibility |
| FR-1.08 Client-specific rule | Temperature-controlled tickets require a zone and initial reading. Before closure (`RESOLVED -> CLOSED`) or closing a duplicate via CR-1 merge, a staff `isFollowUpCheck: true` comment with a non-null `temperatureReading` on that ticket is enforced atomically inside `PATCH /api/v1/tickets/:id/status` and `POST /api/v1/tickets/:id/merge` (`temperature-closure.ts`). |

## 11. Non-Functional Requirements

- **NFR-01 Tenancy:** Every table has `organisationId`; composite foreign keys enforce relational integrity, `authenticate` binds active `organisationId` in `AsyncLocalStorage` (`tenant-context.ts`), and the Prisma client extension (`prisma.ts`) enforces query scoping automatically across tenant models. Cross-tenant access returns 404.
- **NFR-02 Access control:** Maintain a role-permission matrix and test permitted and denied access.
- **NFR-03 Data integrity:** Use transactions, constraints or locking where needed. Test 20 parallel requests at the critical write.
- **NFR-04 API standard:** Use `/api/v1`, Zod, consistent errors, cursor pagination and idempotency keys.
- **NFR-05 Performance:** Target p95 below 300 ms for list/detail APIs at 50 virtual users and Lighthouse 90+ on key pages. Load testing applies from Phase 2.
- **NFR-06 Reliability:** Use retry with backoff, a dead-letter queue, an admin view, `/health` and `/ready`.
- **NFR-07 Security:** Hash passwords with Argon2 or bcrypt; use refresh-token rotation, Helmet, CORS allow-list and file checks. Never commit secrets.
- **NFR-08 Observability:** Use structured JSON logs with request IDs and Sentry on frontend and backend.
- **NFR-09 Audit:** Record who changed business-critical data and when.
- **NFR-10 Testing:** Target 70% service coverage, Playwright for the main journey and tests in CI.
- **NFR-11 Documentation:** Maintain the design document, ADRs, OpenAPI, runbook and release notes.

## 12. Change Request CR-1

**Requirement:** Merge duplicate tickets.

The duplicate ticket will be closed, and its comments and watchers will be moved to the original ticket.

An impact estimate has been prepared covering affected data, API, interface, testing, effort and risks: see [CR-1 Impact Estimate](cr-1-impact-estimate.md). Implementation is gated on the teammate-owned watcher model (`TicketWatcher`).

## 13. Testing Strategy

The following testing approach is proposed:

- Unit tests using Vitest.
- API tests using Supertest.
- Frontend journey tests using Playwright.
- Tenant isolation test between two organisations.
- Permission tests for protected routes.
- Concurrency test using 20 parallel assignment requests.
- Automated tests for the client-specific rule once confirmed.
- CI execution through GitHub Actions.

## 14. Deployment Strategy

The application will use Docker and docker-compose for its development environment.

GitHub Actions will run the automated checks. Render will be used for staging and production deployment.

Environment variables will be managed outside the repository. An `.env.example` file will document the required configuration without exposing secrets.

## 15. Risks and Open Questions

| Question / Risk | Status |
|---|---|
| Individual or team assignment | confirmation success |
| Assigned product module | confirm |
| GitHub repository | https://github.com/gopiprakan/DeskOps.git |
| Client-specific rule (FR-1.08) | Implemented and verified across unit (`ticket.routes.test.ts`), PostgreSQL integration (`frostmere-closure.test.ts`, 5/5 passed), and Playwright E2E tests. Deployed environment verification pending Keyur's Render deployment. |
| Final database relationships | To be reviewed |
| External email provider | Mock endpoint available as fallback |

## 16. Implementation Milestones

| Milestone | Official due date |
|---|---|
| Technical design approved | 14 November 2026 |
| Walking skeleton on staging | 16 November 2026 |
| Core flows complete on staging | 20 November 2026 |
| CR-1 issued | 21 November 2026 |
| Submission opens | 2 December 2026 |
| Final v1.0.0 submission | 7 December 2026, 11:59 PM IST |

## 17. Approval

**Prepared by:** [Gopiprakan] 
**Reviewed by:** [Shaurya Pandey]  
**Approval status:**[done]
**Review date:** [confirmed]


---

## 18. Detailed Design Notes (Proposed for Mentor Review)

The details below turn the requirements into an implementable design. Items described as "proposed" must be reviewed before they are treated as approved architecture.

### 18.1 Tenant context and database integrity

- The authenticated request must establish the user's organisation context on the server.
- Tenant context must be derived from the authenticated account/session, not from a browser-supplied `organisationId`.
- Every tenant-owned table must contain a non-null `organisationId` and be queried through tenant-scoped repositories.
- The Organisation table is the tenant root; its `organisationId` is the tenant identifier. Child records reference that tenant.
- Use composite uniqueness and foreign-key constraints where relationships must remain within one organisation (for example, `organisationId + propertyId` and `organisationId + ticketId`).
- A missing or cross-tenant record should return HTTP 404 for the tenant-isolation acceptance test.
- Seed data must be clearly labelled as sample data and must not contain production information.

### 18.2 Proposed database relationships

The following relationship model is an initial design proposal and must be checked against the assigned client rule before migrations are written.

```mermaid
erDiagram
  ORGANISATION ||--o{ PROPERTY : owns
  ORGANISATION ||--o{ USER : contains
  PROPERTY ||--o{ UNIT : contains
  UNIT ||--o{ TICKET : receives
  USER ||--o{ TICKET : creates
  USER ||--o| TECHNICIAN_PROFILE : may_have
  TECHNICIAN_PROFILE ||--o{ TECHNICIAN_SKILL : has
  TECHNICIAN_PROFILE ||--o{ TECHNICIAN_PROPERTY_COVERAGE : covers
  PROPERTY ||--o{ TECHNICIAN_PROPERTY_COVERAGE : included_in
  TICKET ||--o{ TICKET_EVENT : records
  TICKET ||--o{ COMMENT : has
  TICKET ||--o{ ATTACHMENT : has
  TICKET ||--o{ WATCHER : followed_by
  TICKET ||--o| ACTIVE_ASSIGNMENT : assigned_through
```

Proposed table responsibilities:

| Table | Important fields / constraints |
|---|---|
| Organisation | `organisationId` tenant key, name, createdAt |
| Property | organisationId, propertyId, name; unique within organisation |
| Unit | organisationId, unitId, propertyId, unit label; property must belong to same organisation |
| User | organisationId, userId, email, passwordHash, role, account status; unique email within organisation |
| TechnicianProfile | organisationId, userId, availability/profile fields |
| Skill | organisationId, id, name; unique name within organisation |
| TechnicianSkill | organisationId, technicianProfileId, skillId; composite FK to TechnicianProfile and Skill |
| TechnicianPropertyCoverage | organisationId, technicianProfileId, propertyId; composite FK to TechnicianProfile and Property |
| Ticket | organisationId, ticketId, unitId, createdBy, requiredSkillId (optional), priority, status, timestamps |
| TicketEvent | organisationId, ticketId, actorUserId, eventType, before/after values, createdAt |
| Comment | organisationId, ticketId, authorUserId, visibility, body, createdAt |
| Attachment | organisationId, ticketId, uploaderUserId, objectKey, contentType, sizeBytes, status |
| Watcher | organisationId, ticketId, userId; unique ticket/user pair |
| ActiveAssignment | organisationId, ticketId, technicianUserId, assignedBy, assignedAt; one active assignment per ticket |

All tenant-owned tables, including join/history tables, must carry `organisationId`. Exact field names and Prisma relation definitions are subject to design review.

### 18.3 Ticket lifecycle and transition rules

The required states are: `new`, `triaged`, `assigned`, `in_progress`, `on_hold`, `resolved` and `closed`.

The requirements name the states and require a strict state machine, but do not spell out every permitted edge. The following is therefore a proposed transition policy for mentor review:

| Current state | Proposed next state(s) |
|---|---|
| new | triaged |
| triaged | assigned |
| assigned | in_progress |
| in_progress | on_hold, resolved |
| on_hold | in_progress |
| resolved | closed; reopen to in_progress only inside the configured reopen window |
| closed | no transition unless an explicit policy is approved |

The service layer must validate the transition. A status change and its TicketEvent record must be written in one database transaction. The API must reject illegal transitions with a consistent 4xx error. The reopen window must be configurable, not hard-coded.

**Proposed reopen-window policy (pending mentor confirmation):**
- Default window: `72` hours, configured via `TICKET_REOPEN_WINDOW_HOURS` (validated as a positive integer).
- Permitted edge: `RESOLVED -> IN_PROGRESS` only (`CLOSED` tickets cannot reopen).
- Authorised roles: `ADMIN` and `MANAGER` within their organisation, and `RESIDENT` for their own created tickets only; `TECHNICIAN` cannot reopen tickets.
- Safety & audit rules: Reopen is rejected if `resolvedAt` is `null` or if `now - resolvedAt > window`; on success, `resolvedAt` is cleared (`null`), `assignedToId` is preserved, and the actor/transition is recorded atomically in `TicketEvent`.

### 18.4 Assignment concurrency

The critical assignment operation must be transactional.

Proposed behavior:
1. Authenticate the caller and establish organisation context.
2. Confirm the ticket and technician belong to the same organisation.
3. Confirm the technician covers the ticket's property (`TechnicianPropertyCoverage`) and, when `requiredSkillId` is set on the ticket, holds the required skill (`TechnicianSkill`). See [Skills & Property Coverage Guide](skills-coverage-guide.md) for API details and existing-technician onboarding/backfill steps.
4. Perform a conditional write or row-locked transaction so only one concurrent request can claim an unassigned ticket.
5. Create the assignment record and audit event only for the winning request.
6. Return a conflict response to losing concurrent requests.

Acceptance test: send 20 parallel assignment requests for the same unassigned ticket and verify that exactly one active assignment exists. Reassignment behavior, if required, must be separately specified and must preserve history.

### 18.5 API conventions

- All application routes use the `/api/v1` prefix.
- Request bodies, query strings and path parameters are validated using Zod.
- `X-Request-Id` middleware validates or generates a correlation ID returned in headers, structured Pino logs, Sentry tags, and error bodies.
- `GET /api/v1/tickets` and `GET /api/v1/admin/audit-logs` use deterministic cursor pagination (`createdAt DESC, id DESC`), returning `nextCursor` and `pagination: { limit, hasMore, nextCursor }`.
- Protected POST operations support tenant-scoped `Idempotency-Key` headers stored in `IdempotencyRecord` with `IN_PROGRESS` concurrency guards and payload-hash conflict checks (`409 IDEMPOTENCY_CONFLICT`).
- Interactive Swagger UI is served at `/docs` with the OpenAPI 3.0.3 JSON specification at `/docs/openapi.json`.
- Uniform error shape (preserving top-level `message` for backward compatibility):

```json
{
  "message": "The request is invalid.",
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "The request is invalid.",
    "requestId": "request-id"
  }
}
```

### 18.6 Attachments

1. The authenticated user requests an upload URL for a permitted image or PDF.
2. The API checks organisation access, ticket access, declared file size and allowed content type.
3. The API returns a short-lived presigned URL for the configured S3-compatible storage.
4. After upload, the server verifies the stored object's actual type and size before marking it accepted.
5. A BullMQ worker generates a thumbnail for supported images.
6. Attachment metadata and processing status are stored against the ticket and organisation.

The browser must not be trusted as the sole source of file type or size validation.

### 18.7 Email-to-ticket

- `POST /api/v1/email/inbound` verifies HMAC-SHA256 webhook signatures (`x-email-signature` with `EMAIL_WEBHOOK_SECRET` over raw request body) and validates payloads via Zod.
- `POST /api/v1/email/mock` enforces JWT authentication and `ADMIN` / `MANAGER` roles, deriving `organisationId` from authenticated context and sharing `processInboundEmail`.
- Senders are resolved and authorised within `organisationId`; emails without a reply token create tickets (excluding `TECHNICIAN` senders, resolving unit from explicit `unitId`/`propertyId` or matching `Resident.email`).
- Replies containing a verified HMAC reply token (`[Ref: DESKOPS-<ticketId>-<16hex>]`) thread comments onto the target ticket if permitted by role/ownership (`ADMIN`/`MANAGER`, creator `RESIDENT` with `PUBLIC` visibility only, or assigned `TECHNICIAN`), returning `409` for merged tickets.
- Duplicate deliveries are prevented via the `InboundEmailMessage` table keyed on `(organisationId, providerMessageId)` inside transactions and `P2002` race handling.

### 18.8 Comments and real-time updates

- Each comment is marked `PUBLIC` or `INTERNAL`. Residents can see public comments only; staff-only internal comments must never be sent to resident HTTP responses or resident Socket.io rooms.
- Socket.io attaches to the HTTP server and authenticates every handshake with a valid `JWT_ACCESS_SECRET` (`HS256`) token (`sub`, `organisationId`, `role`).
- Authenticated clients join tenant-scoped rooms automatically (`org:<orgId>:user:<userId>`, and `org:<orgId>:staff` for `ADMIN`/`MANAGER`) and join `org:<orgId>:ticket:<ticketId>:public` (plus `:internal` for non-`RESIDENT` roles only) after passing `ticket:join` tenant and role authorization checks.
- Committed mutations emit `ticket:created`, `ticket:assigned`, `ticket:status_updated`, `comment:created`, and `ticket:merged` only after DB commits succeed, routing `INTERNAL` comments exclusively to staff, internal ticket rooms, and the assigned technician's user room (never to resident rooms or public ticket rooms). Reassignments and status broadcasts also evict stale ticket-room memberships when assignee/creator authorization changes. The database remains the source of truth if a client misses a real-time event.

### 18.9 Background jobs, reliability, and auditability

BullMQ workers (`attachments` queue with exponential backoff and dead-letter handoff to `attachments-dlq`) handle asynchronous thumbnail processing:

- Exhausted jobs move to `attachments-dlq` while retaining failed state for inspection and marking the `Attachment` record `FAILED`.
- `ADMIN` users can inspect tenant-filtered failed jobs at `GET /api/v1/admin/queues/failed` and perform controlled replay via `POST /api/v1/admin/queues/:queueName/jobs/:jobId/replay`.
- `AuditLog` captures sensitive administrative and security actions (login, refresh-token reuse revocation, logout, ticket assignments/status changes/merges, skill/coverage management, and failed-job replays) after redacting passwords, tokens, and secrets, exposed to `ADMIN` users at `GET /api/v1/admin/audit-logs`.
- Refresh tokens are issued on `/auth/login`, rotated once per use via `/auth/refresh` (storing only SHA-256 hashes in `RefreshToken` with session-family revocation on token reuse and cross-tenant `404` protection), and revocable via `/auth/logout`.
- `/health` exposes process health and `/ready` checks PostgreSQL connectivity.

### 18.10 Role-by-Action Permission Matrix

Backend routes enforce strict JWT authentication, tenant scoping (`organisationId`), and explicit `requireRole(...)` + resource ownership guards. The table below documents the implemented Phase 1 permission matrix across all four system roles (with provisional rules noted where awaiting mentor sign-off):

| Action / Endpoint | Resident | Technician | Manager | Admin |
|---|---:|---:|---:|---:|
| Sign in / refresh / logout / profile (`/api/v1/auth/*`) | Own tenant | Own tenant | Own tenant | Own tenant |
| Create ticket (`POST /api/v1/tickets`) | Yes | No (`403`) | Yes | Yes |
| List tickets & dashboard metrics (`GET /api/v1/tickets`, `/metrics`) | Own created | Assigned | All in tenant | All in tenant |
| View ticket details & history (`GET /api/v1/tickets/:id`, `/history`) | Own created | Assigned | All in tenant | All in tenant |
| Search properties & units (`GET /api/v1/properties`, `/units`) | Own tenant | Own tenant | Own tenant | Own tenant |
| Search technicians & eligibility (`GET /api/v1/technicians`) | No (`403`) | No (`403`) | Own tenant | Own tenant |
| View skills directory & tech profile (`GET /api/v1/skills`, `/technicians/:userId`) | No (`403`) | Own profile + skills | Own tenant | Own tenant |
| Manage skills & property coverage (`POST/DELETE /skills`, `/coverage`) | No (`403`) | No (`403`) | Own tenant | Own tenant |
| Triage / close ticket (`PATCH /tickets/:id/status`) | No (`403`) | Work edges (`IN_PROGRESS`, `ON_HOLD`, `RESOLVED`) on assigned | Yes | Yes |
| Reopen `RESOLVED` → `IN_PROGRESS` (72h proposed window) | Own created | No (`403`) | Yes | Yes |
| Assign technician (`PATCH /tickets/:id/assign`) | No (`403`) | No (`403`) | Yes | Yes |
| Merge duplicate ticket (CR-1 `POST /tickets/:id/merge`) | No (`403`) | No (`403`) | Yes | Yes |
| Add/view `PUBLIC` comments & manage own watchers | Own created | Assigned (view/comment) | Yes | Yes |
| Add/view `INTERNAL` comments & Socket `:internal` room | No (`403`/filtered) | Assigned | Yes | Yes |
| Upload initiation & download attachments | Own created | Assigned | Yes | Yes |
| Complete attachment upload (`POST .../complete`) | Own created (uploader) | Assigned (uploader) | Uploader | Uploader |
| Send mock inbound email (`POST /api/v1/email/mock`) | No (`403`) | No (`403`) | Yes | Yes |
| Failed BullMQ job inspection/replay & audit logs (`/admin/*`) | No (`403`) | No (`403`) | No (`403`) | Yes |

Every protected endpoint is covered by automated permitted-role, denied-role (`403`), and cross-tenant isolation (`404`) tests.

### 18.11 Acceptance-criteria traceability

| Acceptance criterion | Implementation evidence | Automated/manual verification |
|---|---|---|
| AC-1.1 Tenant isolation | Authenticated tenant context and scoped repositories | Organisation A requests B's ticket ID and receives 404 |
| AC-1.2 Safe assignment | Transaction/conditional write and active-assignment constraint | 20 parallel requests produce exactly one active assignment |
| AC-1.3 Full ticket lifecycle | State transition service and event timeline | Playwright journey from ticket creation through closure on production |
| AC-1.4 CR-1 merge | Merge service moves comments/watchers and closes duplicate | Automated service/API tests and production demonstration; impact estimate in release notes |
| AC-1.5 Client-specific rule | Confirmed client rule implemented in the correct flow | At least one automated test and demonstration |

### 18.12 Phase 1 scope boundary for SLA behavior

The product title includes an SLA engine and the business context discusses agreed handling times and SLA compliance. This Phase 1 document is specifically Ticketing Core and does not define a detailed SLA calculation, pause calendar, escalation policy or breach-notification algorithm. This design therefore does not invent those rules. Any SLA behavior required in Phase 1 must be clarified from the assigned client requirement or a revised programme instruction.

### 18.13 Decisions still requiring confirmation

- Verify Frostmere FR-1.08 on the deployed staging and production APIs once Keyur deploys the merged `main` release.
- Whether the solo intern owns all product modules or a defined subset.
- Mentor-confirmed backend framework choice (Express or NestJS).
- Final role names, permissions and transition edges.
- Reopen-window duration and who may reopen (proposed implementation uses `TICKET_REOPEN_WINDOW_HOURS=72` for `ADMIN`, `MANAGER`, and creator `RESIDENT`, pending mentor confirmation).
- Email provider or mock endpoint contract.
- S3-compatible storage provider and free-tier configuration.
- Whether an existing repository/team workflow must be followed.

No pending item above should be represented as mentor-approved until confirmation is received.
