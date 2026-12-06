import { describe, expect, it } from "vitest";
import {
  canAccessAdminConsole,
  canCreateTicket,
  canPostInternalComment,
  canViewSkillsAndCoverage,
  getPermittedStatusTransitions,
} from "./permissions";

describe("Role permissions and ticket state machine helpers", () => {
  it("gates navigation and action capabilities accurately per role", () => {
    expect(canCreateTicket("RESIDENT")).toBe(true);
    expect(canCreateTicket("MANAGER")).toBe(true);
    expect(canCreateTicket("ADMIN")).toBe(true);
    expect(canCreateTicket("TECHNICIAN")).toBe(false);

    expect(canViewSkillsAndCoverage("RESIDENT")).toBe(false);
    expect(canViewSkillsAndCoverage("TECHNICIAN")).toBe(true);

    expect(canPostInternalComment("RESIDENT")).toBe(false);
    expect(canPostInternalComment("TECHNICIAN")).toBe(true);

    expect(canAccessAdminConsole("ADMIN")).toBe(true);
    expect(canAccessAdminConsole("MANAGER")).toBe(false);
  });

  it("computes permitted status transitions per role and ticket ownership", () => {
    expect(
      getPermittedStatusTransitions({
        role: "RESIDENT",
        userId: "res-1",
        ticket: {
          status: "RESOLVED",
          createdById: "res-1",
          assignedToId: "tech-1",
          mergedIntoTicketId: null,
        },
      })
    ).toEqual(["IN_PROGRESS"]);

    expect(
      getPermittedStatusTransitions({
        role: "RESIDENT",
        userId: "res-2",
        ticket: {
          status: "RESOLVED",
          createdById: "res-1",
          assignedToId: "tech-1",
          mergedIntoTicketId: null,
        },
      })
    ).toEqual([]);

    expect(
      getPermittedStatusTransitions({
        role: "TECHNICIAN",
        userId: "tech-1",
        ticket: {
          status: "IN_PROGRESS",
          createdById: "res-1",
          assignedToId: "tech-1",
          mergedIntoTicketId: null,
        },
      })
    ).toEqual(["ON_HOLD", "RESOLVED"]);

    expect(
      getPermittedStatusTransitions({
        role: "TECHNICIAN",
        userId: "tech-1",
        ticket: {
          status: "RESOLVED",
          createdById: "res-1",
          assignedToId: "tech-1",
          mergedIntoTicketId: null,
        },
      })
    ).toEqual([]);

    expect(
      getPermittedStatusTransitions({
        role: "MANAGER",
        userId: "mgr-1",
        ticket: {
          status: "RESOLVED",
          createdById: "res-1",
          assignedToId: "tech-1",
          mergedIntoTicketId: null,
        },
      })
    ).toEqual(["CLOSED", "IN_PROGRESS"]);
  });
});
