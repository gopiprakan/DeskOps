import { TicketStatus, UserRole } from "../types/api";

export function canCreateTicket(role: UserRole): boolean {
  return role === "ADMIN" || role === "MANAGER" || role === "RESIDENT";
}

export function canViewSkillsAndCoverage(role: UserRole): boolean {
  return role === "ADMIN" || role === "MANAGER" || role === "TECHNICIAN";
}

export function canManageSkillsAndCoverage(role: UserRole): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canAssignTicket(role: UserRole): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canMergeTickets(role: UserRole): boolean {
  return role === "ADMIN" || role === "MANAGER";
}

export function canPostInternalComment(role: UserRole): boolean {
  return role === "ADMIN" || role === "MANAGER" || role === "TECHNICIAN";
}

export function canAccessAdminConsole(role: UserRole): boolean {
  return role === "ADMIN";
}

const STATE_MACHINE_EDGES: Record<TicketStatus, TicketStatus[]> = {
  NEW: ["TRIAGED"],
  TRIAGED: [],
  ASSIGNED: ["IN_PROGRESS"],
  IN_PROGRESS: ["ON_HOLD", "RESOLVED"],
  ON_HOLD: ["IN_PROGRESS"],
  RESOLVED: ["CLOSED", "IN_PROGRESS"],
  CLOSED: [],
};

export function getPermittedStatusTransitions(params: {
  role: UserRole;
  userId: string;
  ticket: {
    status: TicketStatus;
    createdById: string;
    assignedToId: string | null;
    mergedIntoTicketId: string | null;
  };
}): TicketStatus[] {
  const { role, userId, ticket } = params;
  if (ticket.mergedIntoTicketId || ticket.status === "CLOSED") {
    return [];
  }

  const edges = STATE_MACHINE_EDGES[ticket.status] ?? [];
  if (role === "ADMIN") {
    return edges;
  }

  if (role === "MANAGER") {
    return edges.filter((next) => {
      if (ticket.status === "NEW" && next === "TRIAGED") return true;
      if (ticket.status === "RESOLVED" && (next === "CLOSED" || next === "IN_PROGRESS")) {
        return true;
      }
      return false;
    });
  }

  if (role === "TECHNICIAN") {
    if (ticket.assignedToId !== userId) {
      return [];
    }
    return edges.filter((next) => {
      if (ticket.status === "RESOLVED" && next === "IN_PROGRESS") {
        return false; // Technicians cannot reopen RESOLVED tickets
      }
      return next === "IN_PROGRESS" || next === "ON_HOLD" || next === "RESOLVED";
    });
  }

  if (role === "RESIDENT") {
    if (ticket.createdById === userId && ticket.status === "RESOLVED") {
      return ["IN_PROGRESS"];
    }
    return [];
  }

  return [];
}
