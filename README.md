# DeskOps — Service Desk Platform with an SLA Engine

Phase 1: Ticketing Core · LogicVeda Web Development Internship

> Do not commit local `.env` files, real credentials, database dumps, or confidential programme documents.

## Live Application

| Service | URL |
|---|---|
| Frontend | `PASTE_FRONTEND_LIVE_URL_HERE` |
| Backend API | `PASTE_BACKEND_LIVE_URL_HERE` |
| API documentation | `PASTE_SWAGGER_LIVE_URL_HERE` |

Deployment URLs and live smoke-test evidence are awaiting confirmation. Do not publish test passwords in this repository.

## Overview

DeskOps is a multi-tenant service desk application for managing property maintenance requests, technician assignments, ticket history and communication. Phase 1 delivers the ticketing core; broader SLA automation is outside this release's verified scope.

## Project Status

- **Phase:** 1 — Ticketing Core (Release Candidate `v1.0.0`)
- **Backend API & Worker:** Implemented and verified (Express 5 + TypeScript + Prisma + PostgreSQL + Redis/BullMQ + Socket.io + S3 presigned uploads)
- **Frontend Web App:** Implemented and verified (React 18 + TypeScript + Vite + Tailwind CSS + TanStack Query + Zod + Socket.io Client)
- **Frostmere (FR-1.08)** requires a zone and an initial reading, then a comment with a follow-up temperature before closure. Normal closure and duplicate merge reject closure of temperature-controlled tickets without a qualifying staff follow-up reading. See the [release verification checklist](docs/submission-checklist.md).
- **Change Request CR-1:** Atomic duplicate ticket merge implemented; impact estimate recorded in [docs/cr-1-impact-estimate.md](docs/cr-1-impact-estimate.md).

## Core Features

- Organisation-scoped data and four roles: ADMIN, MANAGER, TECHNICIAN and RESIDENT.
- Ticket creation, triage, assignment, progress tracking, resolution, closure and configurable reopening.
- Technician skill and property coverage validation, searchable lookups and dashboard metrics.
- Transactional ticket event history, public/internal comments and watchers.
- Private presigned attachments, MIME/size validation, asynchronous PNG/JPEG/PDF thumbnails, retries and dead-letter queue.
- Signed inbound email and mock email adapter, reply threading and real-time Socket.io notifications.
- Temperature-controlled closure validation and atomic duplicate-ticket merge.
- JWT authentication, refresh rotation, tenant query scoping, audit logs and administrative queue controls.

### Ticket lifecycle

```mermaid
flowchart LR
  NEW --> TRIAGED --> ASSIGNED --> IN_PROGRESS
  IN_PROGRESS --> ON_HOLD
  ON_HOLD --> IN_PROGRESS
  IN_PROGRESS --> RESOLVED --> CLOSED
  RESOLVED -->|Policy-controlled reopen| IN_PROGRESS
```

## Architecture

```mermaid
flowchart TD
  UI[React web application] --> API[Express REST API and Socket.io]
  API --> DB[(PostgreSQL / Prisma)]
  API --> Q[(Redis / BullMQ)]
  API --> S3[Private S3-compatible storage]
  UI -->|Presigned transfer| S3
  Q --> W[Attachment worker]
  W --> S3
  W --> DB
```

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Zod, Socket.io Client, Sentry React |
| Backend | Node.js 22, TypeScript, Express, Zod, Swagger/OpenAPI (`/docs`, `/docs/openapi.json`) |
| Data | PostgreSQL 16, Prisma ORM (11 applied migrations), Redis 7 |
| Jobs & Realtime | BullMQ (`attachments` worker + `attachments-dlq` dead-letter queue), Socket.io |
| Storage | Private S3-compatible object storage (AWS S3 / Cloudflare R2 / Moto S3 for local CI) |
| Delivery & Quality | Docker Compose, GitHub Actions, Render (`render.yaml`), Vitest, Supertest, Playwright, Pino JSON logs, Sentry |

## Repository Structure

```text
├── frontend/                   # React 18 SPA, Vitest UI tests, Playwright E2E
├── backend/                    # Express API, Prisma schema & migrations, BullMQ attachment worker
├── docs/
│   ├── adr/                    # Architecture Decision Records (0001–0005)
│   ├── postman/                # Importable Postman v2.1 API collection
│   ├── technical-design.md     # Technical design, API catalogue & permission matrix
│   ├── runbook.md              # Deploy, rollback, secret rotation, backup & DLQ operations
│   ├── release-notes-v1.0.0.md # Release notes, CR-1 summary & verified metrics
│   ├── submission-checklist.md # Acceptance traceability & individual contributions
│   └── openapi.json            # Exported OpenAPI 3.0.3 specification
├── infra/                      # Staging & storage deployment notes
├── render.yaml                 # Render blueprint (frontend, API, worker, Postgres, Redis)
├── .github/workflows/ci.yml    # GitHub Actions CI (foundation, backend+coverage, frontend+E2E)
├── docker-compose.yml          # Local PostgreSQL 16 and Redis 7 development services
├── docker-compose.test.yml     # Isolated disposable PostgreSQL container (port 5433)
└── CHANGELOG.md
```

## Prerequisites

- **Node.js:** `22.x` (see `.nvmrc`)
- **Docker Desktop:** For local PostgreSQL, Redis, and isolated integration/S3 tests
- **Poppler (`pdftoppm`):** Required by the background attachment worker to render PDF first-page thumbnails (`poppler-utils` on Ubuntu/Debian; optional for non-PDF development)

## Local Development Setup

### 1. Start Infrastructure

```bash
cp .env.example .env
docker compose up -d
docker compose ps
```

### 2. Configure & Run Backend API

Configure `backend/.env` with local development values (never commit `backend/.env`):
- `DATABASE_URL` pointing to local `deskops` PostgreSQL (`localhost:5432`)
- `JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET` (distinct >= 32-char secrets)
- `EMAIL_WEBHOOK_SECRET` (HMAC webhook signature secret)
- `TICKET_REOPEN_WINDOW_HOURS=72`
- `REDIS_URL=redis://localhost:6379`
- Optional for live attachments: `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`
- Optional observability: `SENTRY_DSN`, `CORS_ORIGIN`

```bash
cd backend
npm ci
npx prisma generate
npx prisma migrate deploy
npm run build
npm run dev
```

In a second terminal, run the BullMQ attachment thumbnail worker:

```bash
cd backend
npm run worker:attachments
```

Open Swagger API documentation at `http://127.0.0.1:4000/docs` or raw OpenAPI JSON at `http://127.0.0.1:4000/docs/openapi.json`.

### 3. Run Frontend Web Application

```bash
cd frontend
npm ci
npm run dev
```

Visit `http://localhost:5173`. Vite proxies `/api`, `/health`, `/ready`, and `/socket.io` requests to `http://127.0.0.1:4000` by default (configurable via `VITE_BACKEND_PROXY_TARGET`).

## Running Tests & Verification

### Backend Unit Tests & Coverage
```bash
cd backend
npm test
npm run test:coverage
```

### Isolated PostgreSQL Integration Tests
The integration runner enforces strict safety guards (`TEST_DATABASE_URL` required, never falls back to `DATABASE_URL`) and spins up a temporary `tmpfs` PostgreSQL 16 container via `docker-compose.test.yml`:

```bash
cd backend
TEST_DATABASE_URL="postgresql://deskops_test:deskops_test_password@localhost:5433/deskops_test?schema=public" npm run test:integration
```

To include live S3 + Redis + BullMQ worker thumbnail/resilience tests (`attachments-live.test.ts` and `attachments-worker-resilience.test.ts`), start Moto S3 on `127.0.0.1:19000` and test Redis on `127.0.0.1:16379` with `DESKOPS_LIVE_ATTACHMENTS=true` (see `.github/workflows/ci.yml`).

### Frontend Unit Tests & Playwright E2E
```bash
cd frontend
npm run build
npm test
npm run test:e2e
```

## Verification Snapshot

| Check | Recorded result |
|---|---|
| Backend unit tests | 178 / 178 passed |
| Backend integration tests | 50 / 50 passed |
| Frontend unit tests | 18 / 18 passed |
| Playwright end-to-end | 1 passed |
| Service-layer coverage | 73.95% statements; 79.24% lines |
| Prisma migrations | 11 verified locally |
| Main branch CI | Passed on merge commit `207cd84` |

Local test counts are recorded release-candidate results; see the [release notes](docs/release-notes-v1.0.0.md) and [GitHub Actions](https://github.com/gopiprakan/DeskOps/actions) for evidence. Cloud deployment is not certified by these local results.

## Deployment

Render staging uses `render.yaml`; production uses `render.production.yaml`. Configure managed PostgreSQL, Redis, private S3-compatible storage, CORS, authentication secrets and observability through environment variables. Back up the database and check migration status before applying migrations. Verify health, readiness, role access, attachment processing and ticket closure after deployment.

See the [deployment handover](docs/handover-keyur.md) and [operational runbook](docs/runbook.md).

## Security and Known Limitations

- Sharp parser advisories were patched; remaining Prisma and frontend dependency advisories are documented in the runbook and require risk review.
- The provisional 72-hour reopen policy and final permission decisions require mentor confirmation.
- Live deployment evidence and final version-tag verification remain to be confirmed.

## Team Contributions

Backend and final integration: Gopi Prakan ([@gopiprakan](https://github.com/gopiprakan)). Attachment and temperature-rule contributions: Anastazia ([@Annah501-y](https://github.com/Annah501-y)). Deployment coordination: Keyur ([@keyurmishra](https://github.com/keyurmishra)). See [pull requests](https://github.com/gopiprakan/DeskOps/pulls?q=is%3Apr) and the submission checklist for individual contribution evidence.

## Key Documentation Links

- [Technical Design & Permission Matrix](docs/technical-design.md)
- [Architecture Decision Records](docs/adr/README.md)
- [Operational Runbook](docs/runbook.md)
- [Phase 1 Release Notes (`v1.0.0`)](docs/release-notes-v1.0.0.md)
- [CR-1 Duplicate Merge Impact Estimate](docs/cr-1-impact-estimate.md)
- [Infrastructure & Deployment Guide](infra/README.md)
- [OpenAPI 3.0.3 Spec](docs/openapi.json) & [Postman Collection](docs/postman/deskops-phase1.postman_collection.json)
- [Submission & Contribution Checklist](docs/submission-checklist.md)
