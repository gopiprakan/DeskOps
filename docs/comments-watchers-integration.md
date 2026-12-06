# Comments and watchers integration

Integrates PR #1 by Annah501-y while retaining main's TicketComment table and existing migration. The original PR migration is deliberately not included in this tree because it recreates CommentVisibility. Databases that already applied the annie migration require a separately reviewed data-preserving reconciliation before deployment; do not reset them or run this branch blindly. Back up and inspect migration history first. Same-tenant unauthorized comment access retains main's 404 behavior. Frostmere rule remains to be confirmed.

## Upgrade verification
CI runs a separate disposable PostgreSQL schema (`upgrade_ci`), applies the first two migrations, inserts legacy data, applies the integration migration twice via Prisma deploy, and exercises actual HTTP routes with real database records. This covers main's migration history only; the annie database history remains a separate deployment blocker if it contains data. No production database is used.
