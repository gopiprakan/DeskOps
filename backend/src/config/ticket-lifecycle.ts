export const DEFAULT_REOPEN_WINDOW_HOURS = 72;

export class InvalidTicketConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidTicketConfigError";
  }
}

/**
 * Reads and validates TICKET_REOPEN_WINDOW_HOURS as a positive integer.
 * Defaults to 72 hours (pending mentor confirmation) when unset.
 */
export function getReopenWindowHours(): number {
  const raw = process.env.TICKET_REOPEN_WINDOW_HOURS;
  if (raw === undefined) {
    return DEFAULT_REOPEN_WINDOW_HOURS;
  }

  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/.test(trimmed)) {
    throw new InvalidTicketConfigError(
      "TICKET_REOPEN_WINDOW_HOURS must be a positive integer"
    );
  }

  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new InvalidTicketConfigError(
      "TICKET_REOPEN_WINDOW_HOURS must be a positive integer"
    );
  }

  return parsed;
}
