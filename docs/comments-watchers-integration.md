# Comments and watchers integration

Integrates PR #1 by Annah501-y while retaining main's TicketComment table and existing migration. The original PR migration is deliberately not included in this tree because it recreates CommentVisibility. Databases that already applied the annie migration require a separately reviewed data-preserving reconciliation before deployment; do not reset them or run this branch blindly. Back up and inspect migration history first. Same-tenant unauthorized comment access retains main's 404 behavior. Frostmere rule remains to be confirmed.
