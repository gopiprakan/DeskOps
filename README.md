# DeskOps — Service Desk Platform with an SLA Engine

Phase 1: Ticketing Core · LogicVeda Web Development Internship

> Do not commit local `.env` files, real credentials, database dumps, or confidential programme documents.

## Project Status

- **Phase:** 1 — Ticketing Core (Release Candidate `v1.0.0`)
- **Backend API & Worker:** Implemented and verified (Express 5 + TypeScript + Prisma + PostgreSQL + Redis/BullMQ + Socket.io + S3 presigned uploads)
- **Frontend Web App:** Implemented and verified (React 18 + TypeScript + Vite + Tailwind CSS + TanStack Query + Zod + Socket.io Client)
- **Frostmere (FR-1.08)** requires a zone and an initial reading, then a comment with a follow-up temperature before closure. Normal closure and duplicate merge currently accept missing follow-ups. See the [release verification checklist](docs/submission-checklist.md).
- **Change Request CR-1:** Atomic duplicate ticket merge implemented; impact estimate recorded in [docs/cr-1-impact-estimate.md](docs/cr-1-impact-estimate.md).

## Technology Stack

| Layer | Technology |
|---|---|
| Frontend | React 18, TypeScript, Vite, Tailwind CSS, TanStack Query, React Router, Zod, Socket.io Client, Sentry React |
| Backend | Node.js 22, TypeScript, Express, Zod, Swagger/OpenAPI (`/docs`, `/docs/openapi.json`) |
| Data | PostgreSQL 16, Prisma ORM (10 applied migrations), Redis 7 |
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

## Key Documentation Links

- [Technical Design & Permission Matrix](docs/technical-design.md)
- [Architecture Decision Records](docs/adr/README.md)
- [Operational Runbook](docs/runbook.md)
- [Phase 1 Release Notes (`v1.0.0`)](docs/release-notes-v1.0.0.md)
- [CR-1 Duplicate Merge Impact Estimate](docs/cr-1-impact-estimate.md)
- [Infrastructure & Deployment Guide](infra/README.md)
- [OpenAPI 3.0.3 Spec](docs/openapi.json) & [Postman Collection](docs/postman/deskops-phase1.postman_collection.json)
- [Submission & Contribution Checklist](docs/submission-checklist.md)
