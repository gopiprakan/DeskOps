import type { Prisma, Ticket } from "@prisma/client";

export const temperatureCheckRequired =
  "A follow-up temperature check with a temperature reading is required before closing this ticket";

export async function hasRequiredTemperatureCheck(
  tx: Prisma.TransactionClient,
  ticket: Pick<Ticket, "id" | "organisationId" | "isTemperatureControlled">,
): Promise<boolean> {
  if (!ticket.isTemperatureControlled) return true;

  const followUpCheck = await tx.ticketComment.findFirst({
    where: {
      organisationId: ticket.organisationId,
      ticketId: ticket.id,
      isFollowUpCheck: true,
      temperatureReading: { not: null },
    },
    select: { id: true },
  });
  return followUpCheck !== null;
}
