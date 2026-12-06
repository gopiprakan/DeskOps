-- Additive migration on main; preserve TicketComment rows and existing enum.
ALTER TABLE "TicketComment" ADD COLUMN "temperatureReading" DECIMAL(6,2);

-- CreateTable
CREATE TABLE "Watcher" (
    "organisationId" TEXT NOT NULL,
    "ticketId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Watcher_pkey" PRIMARY KEY ("organisationId","ticketId","userId")
);

-- CreateIndex

-- CreateIndex

-- CreateIndex
CREATE INDEX "Watcher_organisationId_userId_idx" ON "Watcher"("organisationId", "userId");

-- AddForeignKey

-- AddForeignKey

-- AddForeignKey
ALTER TABLE "Watcher" ADD CONSTRAINT "Watcher_organisationId_ticketId_fkey" FOREIGN KEY ("organisationId", "ticketId") REFERENCES "Ticket"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Watcher" ADD CONSTRAINT "Watcher_organisationId_userId_fkey" FOREIGN KEY ("organisationId", "userId") REFERENCES "User"("organisationId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
