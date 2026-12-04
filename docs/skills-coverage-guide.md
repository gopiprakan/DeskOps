# Technician Skills & Property Coverage — API Guide and Onboarding Plan

**Scope:** DeskOps Phase 1 (AC-1.2 Assignment Validation)  
**Branch:** `feat/backend-security-tests`

---

## 1. Summary for Teammates (API & Schema Changes)

### Schema Additions (`backend/prisma/schema.prisma`)
* **`Skill`**: Organisation-scoped skill catalog (`id`, `organisationId`, `name`), unique per `(organisationId, name)`.
* **`TechnicianSkill`**: Join table linking `TechnicianProfile` and `Skill` via composite `(organisationId, ...)` foreign keys.
* **`TechnicianPropertyCoverage`**: Join table linking `TechnicianProfile` and `Property` via composite `(organisationId, ...)` foreign keys.
* **`Ticket.requiredSkillId`**: Optional nullable reference to `Skill` (`(organisationId, requiredSkillId)`). Existing tickets without `requiredSkillId` continue to work without requiring a skill match.

> **Teammate compatibility note:** No teammate-owned modules (`TicketComment`, `TicketWatcher`, comments/attachments/realtime) were modified. Note that `PATCH /api/v1/tickets/:id/assign` now returns `400` if a technician lacks property coverage or the ticket's `requiredSkillId`.

---

### New & Updated Endpoints (`/api/v1`)

| Method | Path | Allowed Roles | Description & Key Responses |
|---|---|---|---|
| `POST` | `/api/v1/skills` | `ADMIN`, `MANAGER` | Create a skill (`{ name }`). Returns `201`, `400` (blank), `409` (duplicate in org), `403` (`TECHNICIAN`/`RESIDENT`). |
| `GET` | `/api/v1/skills` | `ADMIN`, `MANAGER`, `TECHNICIAN` | List skills in caller's organisation (`200`), `403` (`RESIDENT`). |
| `GET` | `/api/v1/technicians/:userId` | `ADMIN`, `MANAGER`, `TECHNICIAN` *(own only)* | Fetch technician profile with `skills` and `propertyCoverages`. Cross-org returns `404`; another tech returns `403`. |
| `POST` | `/api/v1/technicians/:userId/skills` | `ADMIN`, `MANAGER` | Add `{ skillId }` to technician (`201`, `404` if tech/skill missing or cross-org, `409` duplicate). |
| `DELETE` | `/api/v1/technicians/:userId/skills/:skillId` | `ADMIN`, `MANAGER` | Remove skill from technician (`200`, `404` if missing). |
| `POST` | `/api/v1/technicians/:userId/coverage` | `ADMIN`, `MANAGER` | Add `{ propertyId }` coverage to technician (`201`, `404` if tech/property missing or cross-org, `409` duplicate). |
| `DELETE` | `/api/v1/technicians/:userId/coverage/:propertyId` | `ADMIN`, `MANAGER` | Remove property coverage (`200`, `404` if missing). |
| `POST` | `/api/v1/tickets` | `ADMIN`, `MANAGER`, `RESIDENT` | Accepts optional `requiredSkillId`. Validates string (`400`) and org membership (`404` `"Skill not found"`). |
| `PATCH` | `/api/v1/tickets/:id/assign` | `ADMIN`, `MANAGER` | Enforces `TechnicianPropertyCoverage` (`400` `"Technician does not cover the ticket's property"`) and `TechnicianSkill` when `requiredSkillId` is set (`400` `"Technician lacks the required skill for this ticket"`). |

---

## 2. Safe Onboarding & Backfill Plan for Existing Technicians

Because `PATCH /api/v1/tickets/:id/assign` requires a matching `TechnicianPropertyCoverage` record, any pre-existing technician without coverage rows will fail assignment with `400` until onboarded.

### Recommended Rollout Order (Zero Data Loss, Non-Destructive)

1. **Deploy additive database migration:**
   ```bash
   npx prisma migrate deploy
   ```
   All new tables and `Ticket.requiredSkillId` (nullable) are additive—no rows are dropped or rewritten.

2. **Audit technicians currently missing property coverage (read-only check):**
   ```sql
   SELECT tp."organisationId", u.id AS "userId", u.email, tp.id AS "technicianProfileId"
   FROM "TechnicianProfile" tp
   JOIN "User" u ON u."organisationId" = tp."organisationId" AND u.id = tp."userId"
   LEFT JOIN "TechnicianPropertyCoverage" tpc
     ON tpc."organisationId" = tp."organisationId"
    AND tpc."technicianProfileId" = tp.id
   WHERE tpc.id IS NULL;
   ```

3. **Backfill coverage explicitly via Admin/Manager API or idempotent SQL:**
   * **Preferred (Per-property explicit assignment):** Administrators or Managers call `POST /api/v1/technicians/:userId/coverage` (and `POST /api/v1/technicians/:userId/skills`) for each technician's assigned properties and skills.
   * **Alternative (Controlled bulk onboarding for single-property/all-property orgs during migration window):** Use an idempotent `INSERT ... ON CONFLICT DO NOTHING` scoped strictly by `organisationId` after confirming with the organisation administrator which properties each technician covers:
     ```sql
     INSERT INTO "TechnicianPropertyCoverage" ("id", "organisationId", "technicianProfileId", "propertyId")
     SELECT
       'cov_' || md5(tp.id || ':' || p.id),
       tp."organisationId",
       tp.id,
       p.id
     FROM "TechnicianProfile" tp
     JOIN "Property" p ON p."organisationId" = tp."organisationId"
     WHERE tp."organisationId" = '<APPROVED_ORG_ID>'
     ON CONFLICT ("organisationId", "technicianProfileId", "propertyId") DO NOTHING;
     ```

4. **Verify post-backfill readiness:**
   * Re-run the read-only audit query in Step 2 and confirm 0 uncovered active technicians remain.
   * For new test/staging technicians, pass `TEST_PROPERTY_ID` (and optional `TEST_SKILL_NAME`) to `src/scripts/create-test-technician.ts`.
