import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  PlusCircle,
  Thermometer,
  Ticket,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { canCreateTicket } from "../lib/permissions";
import { TicketStatus, TicketsListResponse } from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";
import { PriorityBadge, StatusBadge } from "../components/StatusBadge";

const ALL_STATUSES: TicketStatus[] = [
  "NEW",
  "TRIAGED",
  "ASSIGNED",
  "IN_PROGRESS",
  "ON_HOLD",
  "RESOLVED",
  "CLOSED",
];

export function DashboardPage() {
  const { user } = useAuth();

  const ticketsQuery = useQuery({
    queryKey: ["tickets", "dashboard", user?.organisationId, user?.id],
    queryFn: () => apiRequest<TicketsListResponse>("/api/v1/tickets?limit=100"),
  });

  if (!user) return null;

  const tickets = ticketsQuery.data?.tickets ?? [];
  const hasMore = ticketsQuery.data?.pagination?.hasMore ?? false;

  const byStatus = ALL_STATUSES.reduce<Record<TicketStatus, number>>(
    (acc, st) => {
      acc[st] = 0;
      return acc;
    },
    {
      NEW: 0,
      TRIAGED: 0,
      ASSIGNED: 0,
      IN_PROGRESS: 0,
      ON_HOLD: 0,
      RESOLVED: 0,
      CLOSED: 0,
    }
  );

  for (const t of tickets) {
    byStatus[t.status] = (byStatus[t.status] ?? 0) + 1;
  }

  const openCount =
    byStatus.NEW +
    byStatus.TRIAGED +
    byStatus.ASSIGNED +
    byStatus.IN_PROGRESS +
    byStatus.ON_HOLD;
  const highUrgentOpen = tickets.filter(
    (t) =>
      t.status !== "RESOLVED" &&
      t.status !== "CLOSED" &&
      (t.priority === "HIGH" || t.priority === "URGENT")
  ).length;
  const tempControlledOpen = tickets.filter(
    (t) =>
      t.isTemperatureControlled &&
      t.status !== "RESOLVED" &&
      t.status !== "CLOSED"
  ).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Operations Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Live workspace summary for <span className="font-medium">{user.name}</span>{" "}
            ({user.role.toLowerCase()})
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/tickets"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50"
          >
            <span>Browse Tickets</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
          {canCreateTicket(user.role) && (
            <Link
              to="/tickets/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <PlusCircle className="h-4 w-4" aria-hidden="true" />
              <span>New Ticket</span>
            </Link>
          )}
        </div>
      </div>

      {ticketsQuery.error ? <ErrorBanner error={ticketsQuery.error} /> : null}

      {/* KPI Cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Active Queue
            </span>
            <Activity className="h-4 w-4 text-sky-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {ticketsQuery.isLoading ? "—" : openCount}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Open tickets across NEW through ON HOLD
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              High / Urgent Open
            </span>
            <AlertTriangle className="h-4 w-4 text-amber-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {ticketsQuery.isLoading ? "—" : highUrgentOpen}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Priority items requiring rapid attention
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Temperature Controlled
            </span>
            <Thermometer className="h-4 w-4 text-indigo-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {ticketsQuery.isLoading ? "—" : tempControlledOpen}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Active cold-chain / HVAC monitored jobs
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold uppercase tracking-wider">
              Resolved / Closed
            </span>
            <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-hidden="true" />
          </div>
          <p className="mt-3 text-3xl font-bold text-slate-900">
            {ticketsQuery.isLoading ? "—" : byStatus.RESOLVED + byStatus.CLOSED}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            {byStatus.RESOLVED} awaiting closure · {byStatus.CLOSED} closed
          </p>
        </div>
      </div>

      {/* Lifecycle Breakdown */}
      <section
        aria-labelledby="status-breakdown-heading"
        className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="status-breakdown-heading"
            className="text-sm font-semibold text-slate-900"
          >
            Ticket Lifecycle Distribution
          </h2>
          {hasMore && (
            <span className="text-xs text-slate-500">
              Computed from latest 100 accessible tickets
            </span>
          )}
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {ALL_STATUSES.map((status) => (
            <Link
              key={status}
              to={`/tickets?status=${status}`}
              className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 transition-colors hover:border-slate-300 hover:bg-slate-100"
            >
              <StatusBadge status={status} />
              <p className="mt-2 text-xl font-bold text-slate-900">
                {ticketsQuery.isLoading ? "—" : byStatus[status]}
              </p>
            </Link>
          ))}
        </div>
      </section>

      {/* Recent Tickets */}
      <section
        aria-labelledby="recent-tickets-heading"
        className="rounded-xl border border-slate-200 bg-white shadow-sm"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-slate-500" aria-hidden="true" />
            <h2
              id="recent-tickets-heading"
              className="text-sm font-semibold text-slate-900"
            >
              Recent Activity
            </h2>
          </div>
          <Link
            to="/tickets"
            className="text-xs font-semibold text-sky-700 hover:text-sky-800"
          >
            View all tickets →
          </Link>
        </div>

        {ticketsQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="h-12 animate-pulse rounded-lg bg-slate-100"
              />
            ))}
          </div>
        ) : tickets.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <Ticket className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-medium text-slate-800">
              No tickets in your workspace yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {canCreateTicket(user.role)
                ? "Create your first maintenance request to begin tracking."
                : "Tickets assigned to you will appear here automatically."}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {tickets.slice(0, 8).map((ticket) => (
              <Link
                key={ticket.id}
                to={`/tickets/${ticket.id}`}
                className="flex flex-col gap-2 px-5 py-3.5 transition-colors hover:bg-slate-50 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-900">
                    {ticket.title}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {ticket.property.name} · Unit {ticket.unit.unitNumber}
                    {ticket.assignedTo ? ` · Assigned: ${ticket.assignedTo.name}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <PriorityBadge priority={ticket.priority} />
                  <StatusBadge status={ticket.status} />
                </div>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
