# ADR 0003: Private S3 Presigned Attachments with Magic-Byte Verification & BullMQ Worker

- **Status:** Implemented in Phase 1 (Pending Final Review)
- **Date:** 2026-12-05

## Context

Facility maintenance tickets require image (`JPEG`/`PNG`) and `PDF` attachments up to 10 MiB. Uploading raw files through the Node API exhausts server memory/bandwidth, while trusting client-reported MIME types exposes systems to malicious uploads and oversized processing payloads.

## Decision

1. Issue short-lived presigned S3 PUT URLs (`uploadUrl`, 300s expiry) to a temporary `uploadKey` prefix `tenants/<orgId>/attachments/<id>/upload` inside private object storage.
2. On `POST .../complete`, the backend downloads/verifies `Content-Length`, `Content-Type`, actual byte count, and magic-byte signatures (`validSignature`), copies verified bytes to `objectKey` (`.../verified`), marks DB state `QUEUED`, and enqueues a durable BullMQ job (`attempts: 4`, exponential backoff) on Redis queue `attachments`.
3. A dedicated worker (`backend/src/workers/attachments.ts`) renders 320px JPEG thumbnails (using `sharp` with `limitInputPixels: 25000000` and `pdftoppm` with a 15s timeout for PDFs), writes `thumbnailKey`, and sets state `READY`. Exhausted failures mark `FAILED` and move to `attachments-dlq` for Admin inspection and controlled replay.

## Consequences

- **Positive:** Offloads binary transfers from API workers, blocks spoofed MIME uploads (`422`), survives worker restarts, and enforces tenant isolation on short-lived download URLs (`120s`).
- **Trade-off:** Deployment requires Redis, a private S3/R2 bucket with explicit CORS `PUT`/`GET` rules for direct browser uploads, and `poppler-utils` in worker runtime.
