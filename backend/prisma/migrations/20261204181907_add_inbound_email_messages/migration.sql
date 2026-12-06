-- CreateEnum
CREATE TYPE "InboundEmailAction" AS ENUM ('TICKET_CREATED', 'COMMENT_ADDED');

-- CreateTable
CREATE TABLE "InboundEmailMessage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "providerMessageId" TEXT NOT NULL,
    "senderEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "action" "InboundEmailAction" NOT NULL,
    "ticketId" TEXT NOT NULL,
    "commentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboundEmailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboundEmailMessage_organisationId_ticketId_idx" ON "InboundEmailMessage"("organisationId", "ticketId");

-- CreateIndex
CREATE UNIQUE INDEX "InboundEmailMessage_organisationId_providerMessageId_key" ON "InboundEmailMessage"("organisationId", "providerMessageId");

-- AddForeignKey
ALTER TABLE "InboundEmailMessage" ADD CONSTRAINT "InboundEmailMessage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("organisationId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboundEmailMessage" ADD CONSTRAINT "InboundEmailMessage_organisationId_ticketId_fkey" FOREIGN KEY ("organisationId", "ticketId") REFERENCES "Ticket"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboundEmailMessage" ADD CONSTRAINT "InboundEmailMessage_organisationId_commentId_fkey" FOREIGN KEY ("organisationId", "commentId") REFERENCES "TicketComment"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
