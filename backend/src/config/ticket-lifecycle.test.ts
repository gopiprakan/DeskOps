import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_REOPEN_WINDOW_HOURS,
  getReopenWindowHours,
  InvalidTicketConfigError,
} from "./ticket-lifecycle";

describe("getReopenWindowHours", () => {
  const originalEnv = process.env.TICKET_REOPEN_WINDOW_HOURS;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.TICKET_REOPEN_WINDOW_HOURS;
    } else {
      process.env.TICKET_REOPEN_WINDOW_HOURS = originalEnv;
    }
  });

  it("defaults to 72 hours when TICKET_REOPEN_WINDOW_HOURS is unset", () => {
    delete process.env.TICKET_REOPEN_WINDOW_HOURS;
    expect(getReopenWindowHours()).toBe(DEFAULT_REOPEN_WINDOW_HOURS);
    expect(getReopenWindowHours()).toBe(72);
  });

  it("parses valid positive integer values", () => {
    process.env.TICKET_REOPEN_WINDOW_HOURS = "24";
    expect(getReopenWindowHours()).toBe(24);

    process.env.TICKET_REOPEN_WINDOW_HOURS = " 168 ";
    expect(getReopenWindowHours()).toBe(168);
  });

  it("rejects zero, negative, fractional, empty, and non-numeric values", () => {
    for (const badValue of ["", "   ", "0", "-10", "1.5", "72h", "abc"]) {
      process.env.TICKET_REOPEN_WINDOW_HOURS = badValue;
      expect(() => getReopenWindowHours()).toThrow(InvalidTicketConfigError);
    }
  });
});
