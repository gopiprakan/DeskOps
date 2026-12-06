# DeskOps Staging & Deployment Infrastructure

Do not commit real secrets, tokens, or database credentials to this directory. All sensitive values must be configured via Render environment groups or external secret managers.

---

## 1. Render Blueprint Architecture (`render.yaml`)

`render.yaml` prepares five coordinated components for staging:

1. **`deskops-staging-db` (`postgresql:16`)**: Managed PostgreSQL database with composite tenant constraints across 11 Prisma migrations (see also [render.production.yaml](../render.production.yaml) for production blueprint).
2. **`deskops-staging-redis` (`redis`)**: Managed Redis backing BullMQ queues (`attachments` and `attachments-dlq`).
3. **`deskops-staging-api` (`node` web service)**: Express 5 REST + Socket.io server (`npm run start`) with readiness probe `/ready`.
4. **`deskops-staging-worker` (`docker` background worker)**: `backend/Dockerfile.worker` running `node dist/workers/attachments.js` with `poppler-utils` (`pdftoppm`) installed for PDF thumbnail generation.
5. **`deskops-staging-web` (static site)**: Built Vite React 18 SPA (`frontend/dist`) with SPA rewrite `/* → /index.html`.

---

## 2. Environment Variables (Staging / Production)

### Backend API & Attachment Worker
| Variable | Scope | Notes |
|---|---|---|
| `DATABASE_URL` | API + Worker | Managed PostgreSQL TLS connection string |
| `REDIS_URL` | API + Worker | Managed Redis / Upstash `redis://` or `rediss://` URL |
| `CORS_ORIGIN` | API | Exact comma-separated allowed frontend origins (e.g. `https://deskops-staging-web.onrender.com`) |
| `JWT_ACCESS_SECRET` | API | >= 32-char random secret (`HS256` access JWTs) |
| `JWT_REFRESH_SECRET` | API | Separate >= 32-char random secret placeholder |
| `REFRESH_TOKEN_TTL_DAYS` | API | Refresh token lifetime in days (`7` default) |
| `EMAIL_WEBHOOK_SECRET` | API | HMAC-SHA256 secret for `POST /api/v1/email/inbound` |
| `EMAIL_REPLY_TOKEN_SECRET` | API | HMAC secret for signing email reply tokens (`[Ref: DESKOPS-...]`) |
| `TICKET_REOPEN_WINDOW_HOURS` | API | Positive integer (`72` default, pending mentor confirmation) |
| `S3_ENDPOINT` | API + Worker | Private R2/S3 endpoint (e.g. `https://<account>.r2.cloudflarestorage.com`) |
| `S3_BUCKET` | API + Worker | Private bucket name (never public-read) |
| `S3_REGION` | API + Worker | `auto` for Cloudflare R2 or AWS region (e.g. `us-east-1`) |
| `AWS_ACCESS_KEY_ID` | API + Worker | Scoped bucket IAM / R2 key ID |
| `AWS_SECRET_ACCESS_KEY` | API + Worker | Scoped bucket IAM / R2 secret key |
| `SENTRY_DSN`, `SENTRY_ENVIRONMENT` | API + Worker | Error monitoring configuration (`NFR-08`) |

### Frontend Static Site (Build-Time Vite Variables)
| Variable | Notes |
|---|---|
| `VITE_API_BASE_URL` | Base origin of `deskops-staging-api` (e.g. `https://deskops-staging-api.onrender.com`, no trailing slash) |
| `VITE_SENTRY_DSN` | Frontend Sentry DSN |
| `VITE_SENTRY_ENVIRONMENT` | `staging` or `production` |

---

## 3. CORS, Socket.io & Private S3 Storage Rules

1. **API & Socket.io CORS:** Set `CORS_ORIGIN` on `deskops-staging-api` to match the exact scheme + hostname of `deskops-staging-web` (`https://...` — no trailing slash). Both Express HTTP CORS (`backend/src/app.ts`) and Socket.io CORS (`backend/src/realtime/socket.ts`) read `CORS_ORIGIN`.
2. **Socket.io Connectivity:** `frontend/src/context/RealtimeContext.tsx` connects directly to `VITE_API_BASE_URL` using `transports: ["websocket", "polling"]`. Keep `deskops-staging-api` on a single instance in Phase 1 (or attach `@socket.io/redis-adapter` + sticky sessions before scaling horizontally in Phase 2).
3. **Private Bucket & Browser Presigned PUT CORS:**
   - Enable **Block Public Access** on the S3/R2 bucket (all downloads require backend-issued 120s presigned GET URLs).
   - Configure bucket CORS rules to permit direct browser uploads (`AttachmentsSection.tsx`):
     ```json
     [
       {
         "AllowedOrigins": ["https://deskops-staging-web.onrender.com"],
         "AllowedMethods": ["PUT", "GET", "HEAD"],
         "AllowedHeaders": ["content-type", "content-length"],
         "ExposeHeaders": ["ETag"],
         "MaxAgeSeconds": 300
       }
     ]
     ```

---

## 4. Non-Destructive Staging Migration Preflight

**Never** run `prisma migrate reset` or apply migrations blindly to a shared staging/production database. Because staging databases cannot be checked from this offline workspace without staging credentials, run this exact non-destructive preflight from CI or an authorised release shell **before** triggering `prisma migrate deploy`:

```bash
cd backend
# Step 1: Read-only inspection of _prisma_migrations vs prisma/migrations/
npx prisma migrate status

# Step 2: Back up the database before applying any pending SQL
pg_dump "$STAGING_DATABASE_URL" -Fc -f "deskops-staging-predeploy-$(date +%Y%m%d-%H%M%S).dump"

# Step 3: Apply forward-only pending migrations
npx prisma migrate deploy
```

Note: This repository contains **11** forward Prisma migrations from `20261117173215_init` through `20261206152039_add_follow_up_temperature_check`. If a pre-existing staging database reports historical comment-migration drift (e.g. a previously recorded conflicting migration name), reconcile `_prisma_migrations` against a verified backup before deploying.
