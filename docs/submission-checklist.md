# DeskOps Phase 1 Submission Checklist & Contribution Record

**Release candidate status, 6 December 2026.** All remote feature and contributor branches are ancestors of `integration/phase1-release-verification` (`0f8fe6c`). The FR-1.08 Frostmere follow-up temperature closure checks now pass across unit (`175/175`), PostgreSQL integration (`49/49`, `0` skipped), and CI workflows #49 and #50. Keyur's separate fork returned `404` when previously checked; a saved 22-file excerpt could not establish full commit ancestry. Ready for approved merge to `main`, Keyur's Render deployment, and live release demonstration.

[Draft PR #9](https://github.com/gopiprakan/DeskOps/pull/9) · [Passing consolidated baseline](https://github.com/gopiprakan/DeskOps/actions/runs/47671906876) · [Candidate CI with Frostmere checks](https://github.com/gopiprakan/DeskOps/actions/runs/47672428266)

## 1. Acceptance criteria

| ID | Criterion | Evidence & Automated Verification | Status |
|---|---|---|---|
| **AC-1.1** | Strict multi-tenant isolation (`404` on cross-tenant access) | Composite FKs in Prisma schema; `backend/tests/integration/tenant-isolation.test.ts`, `lookups-metrics.test.ts`, Playwright cross-tenant check (`deskops.e2e.spec.ts`) | Verified |
| **AC-1.2** | Concurrency-safe technician assignment | Atomic assignment + DB constraints verified under 20 simultaneous requests (`backend/tests/integration/concurrency-assignment.test.ts`) | Verified |
| **AC-1.3** | Full ticket lifecycle & role restrictions | State-machine + 72h reopen window + chronological `TicketEvent` + full multi-role Playwright E2E journey (`deskops.e2e.spec.ts`) | CI journey exercised. Production demonstration pending. |
| **AC-1.4** | CR-1 duplicate ticket merge | Transactional closure, comment/watcher migration, immutability triggers (`ticket-merge.test.ts`) + impact estimate (`docs/cr-1-impact-estimate.md`) + `release-notes-v1.0.0.md` | CI journey exercised. Production demonstration pending. |
| **AC-1.5** | Frostmere follow-up reading | Staff `isFollowUpCheck` comment + reading enforced in both `PATCH /tickets/:id/status` and `POST /tickets/:id/merge` (`temperature-closure.ts`); `frostmere-closure.test.ts` (`5/5`), `ticket.routes.test.ts`, and E2E pass. | Verified in Tests (Deployed Demo Pending) |

---

## 2. Individual & Team Contribution Commits

| Area / Deliverable | Author | Representative Commit(s) |
|---|---|---|
| Core security, lifecycle, skills/coverage & DB isolation | Gopiprakan (`gopiprakan2006@gmail.com`) | `9c4e7ea`, `1f454e1`, `08b3a35` |
| Private S3 attachments, BullMQ worker, CR-1 merge & live tests | Gopiprakan S | `ffd430c`, `d9bbfb1`, `f735a6a`, `685226e` |
| Comments and watchers | Annah501-y | [PR #1](https://github.com/gopiprakan/DeskOps/pull/1) |
| JPEG attachment thumbnail integration test | Annah501-y (`littlenie01@gmail.com`) | Original `f720259`, integrated copy `96d3185`, [PR #6](https://github.com/gopiprakan/DeskOps/pull/6) |
| Email-to-ticket (`FR-1.05`) & Socket.io realtime (`FR-1.06`) | Gopiprakan | `8f06405`, `579618b` |
| NFR-04/06/07/08/09 API standards, refresh rotation, Pino/Sentry & Admin ops | Gopiprakan | `2b7079b`, `b3a0aeb`, `61d751b`, `2c168bf` |
| Frostmere FR-1.08 closure rules & comments integration | Annah501-y (`littlenie01@gmail.com`) & Gopiprakan S | `609f605`, `6c8afe8`, `9becb7a`, `0a2f2c0`, `0f8fe6c` |
| React 18 frontend, Playwright E2E, searchable lookups, metrics & CI | Gopiprakan | `420cb62`–`b638cf6`, `a6a7e42`, `9a9391f`, `9d0b99a`, `fe38ed2`, `7220212` |
| Release pipeline, production blueprint, Lighthouse & release docs | ChatGPT Work / Gopiprakan S | `e928417`, `c8e5f01`, `139d819`, `d29f6eb`, `12f2551` |

---

## 3. Backend verification

| Requirement | Evidence and outstanding work |
|---|---|
| FR-1.01–03 | Organisation hierarchy, skills and property coverage, assignment concurrency, lifecycle and event rollback have passing tests. The current matrix gives final closure to managers/admins. The brief describes a technician closing a request. Confirm the intended role or align the transition and its tests. |
| FR-1.04–07 | Images/PDFs, thumbnail generation, worker recovery, email create/thread, Socket.io and comment visibility passed integration tests. |
| FR-1.08 and CR-1 | A controlled ticket requires a zone, initial reading and a staff follow-up comment (`isFollowUpCheck: true`) with a non-null `temperatureReading`. Both `PATCH /tickets/:id/status` and `POST /tickets/:id/merge` enforce `hasRequiredTemperatureCheck` inside the write transaction, returning HTTP `400` without mutating state when missing. Verified across `frostmere-closure.test.ts` (5/5), `ticket-merge.test.ts` (5/5), and Playwright E2E. |
| NFR-01 | Cross-tenant reads tested as 404. Authentication exposes the tenant to handlers. The shared Prisma client has no tenant filter and handlers apply filters manually. The brief requires middleware-enforced query scoping. |
| NFR-02 | Tests cover role and ownership restrictions across ticket, attachment, email, comment and admin flows. The technician skills/coverage suite now exercises both allowed manager removals and denied technician removals. Global read routes allow every signed-in role and rely on authentication and resource scoping. The team must reconcile the final-closure role with the approved matrix. |
| NFR-03 | The 20-request assignment test passed, including the single assignment event. Rollback and simultaneous duplicate-merge tests passed. |
| NFR-04 | Versioned API, OpenAPI, error envelopes, ticket-list cursor and idempotency support have tests. The property/unit lookup endpoints have fixed result caps. Review collection pagination and create-route coverage before sign-off. |
| NFR-05 | Four desktop preview pages exceeded 90 in all categories. See the [measured results](lighthouse-phase1.md). The 50-user load test starts in Phase 2. |
| NFR-06 | Health/readiness, live thumbnail processing, retries, dead-letter recovery and admin replay exercised in CI. Worker interruption demonstration on the release deployment is pending. |
| NFR-07 | Password hashing, token rotation, CORS, Helmet and upload checks are present. Foundation CI now scans tracked files for common credential patterns. |
| NFR-08 | Request-ID propagation, redaction and Sentry configuration are tested. A reviewer-visible event from each deployed application is outstanding. |
| NFR-09 | Audit view and selected actions are tested. Audit insert failures are caught and some audit writes follow the business transaction. Verify all critical writes against the audit requirement. |
| NFR-10 | Both builds passed. Backend units **175/175** (19 files), frontend units **18/18** (7 files), Playwright passed. Services reached **73.95%** statements and **79.24%** lines (`temperature-closure.ts` 100%). Live integration **49/49** passed across **16/16** files with zero skips (including all 5 Frostmere cases). |
| NFR-11 | Design, five ADRs, Swagger, Postman, runbook and release notes are present. Mentor review and deployed documentation links remain outstanding. |

The frontend uses Zod and React state for forms. The prescribed React Hook Form dependency is absent. Record the mentor's written exception and ADR if retaining the current implementation. The repository reported main branch protection disabled. Keep changes in reviewed PRs and resolve this with the mentor or repository administrator.

## 4. Production and submission

| Deliverable | Available | Still required |
|---|---|---|
| D-1.1 | Draft integration PR and tag-triggered CI | Teammate approval, green final commit, protected main, passing main release tag `v1.0.0`, mentor access |
| D-1.2 | [Staging](../render.yaml), [production](../render.production.yaml) and [runbook](runbook.md) | Verified URLs, four labelled role logins per environment, production smoke tests and LogicVeda acceptance results |
| D-1.3–04 | [Design](technical-design.md), [ADRs](adr/README.md), [OpenAPI](openapi.json), [Postman](postman/deskops-phase1.postman_collection.json) | Final reviews and working production `/docs` URL |
| D-1.5–06 | CI test results and coverage/Playwright artifacts, Lighthouse section in release notes | Passing final-tag test report and deployed-page smoke evidence |
| D-1.7–08 | [Release notes](release-notes-v1.0.0.md), [CR-1 estimate](cr-1-impact-estimate.md), rollback/rotation/replay runbook | Record production release SHA, deploy IDs, smoke results and remaining issues |
| D-1.9 | Representative author commits above | Keyur's accessible branch or PR and each intern's own module/platform contribution statement with PR links |

Submit the approved source/tag, deployment URL, demo video, feedback video and final report in the LogicVeda Projects portal by **7 December 2026, 11:59 p.m. IST**. The videos, individual statements and teammate approval need their respective contributors. The draft PR records AI-assisted acceptance testing and verification separately from the original implementation.
