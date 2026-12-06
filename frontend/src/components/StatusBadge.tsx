import { TicketPriority, TicketStatus, UserRole } from "../types/api";

const STATUS_STYLES: Record<TicketStatus, string> = {
  NEW: "bg-sky-100 text-sky-900 border-sky-200",
  TRIAGED: "bg-indigo-100 text-indigo-900 border-indigo-200",
  ASSIGNED: "bg-amber-100 text-amber-900 border-amber-200",
  IN_PROGRESS: "bg-blue-100 text-blue-900 border-blue-200",
  ON_HOLD: "bg-orange-100 text-orange-900 border-orange-200",
  RESOLVED: "bg-emerald-100 text-emerald-900 border-emerald-200",
  CLOSED: "bg-slate-200 text-slate-800 border-slate-300",
};

const PRIORITY_STYLES: Record<TicketPriority, string> = {
  LOW: "bg-slate-100 text-slate-700 border-slate-200",
  MEDIUM: "bg-sky-50 text-sky-800 border-sky-200",
  HIGH: "bg-amber-100 text-amber-900 border-amber-200",
  URGENT: "bg-red-100 text-red-900 border-red-200",
};

const ROLE_STYLES: Record<UserRole, string> = {
  ADMIN: "bg-slate-900 text-white border-slate-900",
  MANAGER: "bg-teal-100 text-teal-900 border-teal-200",
  TECHNICIAN: "bg-indigo-100 text-indigo-900 border-indigo-200",
  RESIDENT: "bg-sky-100 text-sky-900 border-sky-200",
};

export function StatusBadge({ status }: { status: TicketStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight ${STATUS_STYLES[status]}`}
    >
      {status.replace("_", " ")}
    </span>
  );
}

export function PriorityBadge({ priority }: { priority: TicketPriority }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-medium ${PRIORITY_STYLES[priority]}`}
    >
      {priority}
    </span>
  );
}

export function RoleBadge({ role }: { role: UserRole }) {
  return (
    <span
      className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold ${ROLE_STYLES[role]}`}
    >
      {role}
    </span>
  );
}
