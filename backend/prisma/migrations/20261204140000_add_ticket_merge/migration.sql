ALTER TABLE "Ticket" ADD COLUMN "mergedIntoTicketId" TEXT, ADD COLUMN "mergedAt" TIMESTAMP(3), ADD COLUMN "mergedById" TEXT;
CREATE INDEX "Ticket_organisationId_mergedIntoTicketId_idx" ON "Ticket"("organisationId","mergedIntoTicketId");
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_organisationId_mergedIntoTicketId_fkey" FOREIGN KEY ("organisationId","mergedIntoTicketId") REFERENCES "Ticket"("organisationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_organisationId_mergedById_fkey" FOREIGN KEY ("organisationId","mergedById") REFERENCES "User"("organisationId","id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_merge_consistency" CHECK (("mergedIntoTicketId" IS NULL AND "mergedAt" IS NULL AND "mergedById" IS NULL) OR ("mergedIntoTicketId" IS NOT NULL AND "mergedIntoTicketId" <> "id" AND "mergedAt" IS NOT NULL AND "mergedById" IS NOT NULL AND "status" = 'CLOSED'));
-- Serialize new child writes with merge locks, including writes through existing routes.
CREATE FUNCTION deskops_guard_merged_ticket_child() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE merged_id TEXT;
BEGIN
  SELECT "mergedIntoTicketId" INTO merged_id FROM "Ticket" WHERE "organisationId" = NEW."organisationId" AND "id" = NEW."ticketId" FOR KEY SHARE;
  IF merged_id IS NOT NULL THEN RAISE EXCEPTION 'Cannot add records to a merged ticket' USING ERRCODE = '23514'; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_merged_comment BEFORE INSERT OR UPDATE OF "ticketId" ON "TicketComment" FOR EACH ROW EXECUTE FUNCTION deskops_guard_merged_ticket_child();
CREATE TRIGGER guard_merged_watcher BEFORE INSERT OR UPDATE OF "ticketId" ON "Watcher" FOR EACH ROW EXECUTE FUNCTION deskops_guard_merged_ticket_child();
