import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  PlusCircle,
  RotateCcw,
  Search,
  Thermometer,
  Ticket as TicketIcon,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { canCreateTicket } from "../lib/permissions";
import { TicketStatus, TicketsListResponse } from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";
import { PriorityBadge, StatusBadge } from "../components/StatusBadge";

const STATUS_OPTIONS: Array<TicketStatus | "ALL"> = [
  "ALL",
  "NEW",
  "TRIAGED",
  "ASSIGNED",
  "IN_PROGRESS",
  "ON_HOLD",
  "RESOLVED",
  "CLOSED",
];

export function TicketsListPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const statusParam = (searchParams.get("status") as TicketStatus | null) || "ALL";
  const [limit, setLimit] = useState<number>(25);
  const [cursorStack, setCursorStack] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState("");

  const activeCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  const queryParams = new URLSearchParams();
  queryParams.set("limit", String(limit));
  if (statusParam !== "ALL") {
    queryParams.set("status", statusParam);
  }
  if (activeCursor) {
    queryParams.set("cursor", activeCursor);
  }

  const ticketsQuery = useQuery({
    queryKey: [
      "tickets",
      "list",
      user?.organisationId,
      user?.id,
      statusParam,
      limit,
      activeCursor ?? null,
    ],
    queryFn: () =>
      apiRequest<TicketsListResponse>(`/api/v1/tickets?${queryParams.toString()}`),
  });

  if (!user) return null;

  const handleStatusChange = (nextStatus: TicketStatus | "ALL") => {
    setCursorStack([]);
    const next = new URLSearchParams(searchParams);
    if (nextStatus === "ALL") {
      next.delete("status");
    } else {
      next.set("status", nextStatus);
    }
    setSearchParams(next);
  };

  const handleLimitChange = (nextLimit: number) => {
    setLimit(nextLimit);
    setCursorStack([]);
  };

  const rawTickets = ticketsQuery.data?.tickets ?? [];
  const filteredTickets = searchTerm.trim()
    ? rawTickets.filter((t) => {
        const q = searchTerm.trim().toLowerCase();
        return (
          t.title.toLowerCase().includes(q) ||
          t.id.toLowerCase().includes(q) ||
          t.property.name.toLowerCase().includes(q) ||
          t.unit.unitNumber.toLowerCase().includes(q)
        );
      })
    : rawTickets;

  const pagination = ticketsQuery.data?.pagination;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Maintenance Tickets
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Cursor-paginated work queue scoped by tenant and role permissions
          </p>
        </div>

        {canCreateTicket(user.role) && (
          <Link
            to="/tickets/new"
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            <PlusCircle className="h-4 w-4" aria-hidden="true" />
            <span>Create Ticket</span>
          </Link>
        )}
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter by status">
          {STATUS_OPTIONS.map((opt) => {
            const active = statusParam === opt;
            return (
              <button
                key={opt}
                type="button"
                onClick={() => handleStatusChange(opt)}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-slate-900 text-white"
                    : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                {opt.replace("_", " ")}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 sm:w-56">
            <Search
              className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filter page by title or ID..."
              aria-label="Filter visible tickets"
              className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-600">
            <span>Per page</span>
            <select
              value={limit}
              onChange={(e) => handleLimitChange(Number(e.target.value))}
              aria-label="Tickets per page"
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
            </select>
          </label>
        </div>
      </div>

      {ticketsQuery.error ? <ErrorBanner error={ticketsQuery.error} /> : null}

      {/* Table / List */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {ticketsQuery.isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 animate-pulse rounded-lg bg-slate-100" />
            ))}
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <TicketIcon className="mx-auto h-9 w-9 text-slate-400" aria-hidden="true" />
            <p className="mt-3 text-sm font-semibold text-slate-900">
              No matching tickets found
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Try adjusting the status filter or search query.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Ticket</th>
                  <th className="px-4 py-3">Location</th>
                  <th className="px-4 py-3">Priority</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Assigned To</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {filteredTickets.map((ticket) => (
                  <tr key={ticket.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <Link
                        to={`/tickets/${ticket.id}`}
                        className="font-semibold text-slate-900 hover:text-sky-700"
                      >
                        {ticket.title}
                      </Link>
                      <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-slate-500">
                        <span>{ticket.id}</span>
                        {ticket.isTemperatureControlled && (
                          <span className="inline-flex items-center gap-1 rounded bg-indigo-50 px-1.5 py-0.5 font-sans text-[11px] font-medium text-indigo-800">
                            <Thermometer className="h-3 w-3" aria-hidden="true" />
                            {ticket.temperatureReading ?? "Temp"}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      <p className="font-medium">{ticket.property.name}</p>
                      <p className="text-xs text-slate-500">
                        Unit {ticket.unit.unitNumber}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <PriorityBadge priority={ticket.priority} />
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={ticket.status} />
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {ticket.assignedTo ? (
                        ticket.assignedTo.name
                      ) : (
                        <span className="text-xs text-slate-400">Unassigned</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(ticket.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Cursor Pagination Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <span>
            Page {cursorStack.length + 1} · Showing {filteredTickets.length} ticket(s)
          </span>
          <div className="flex items-center gap-2">
            {cursorStack.length > 0 && (
              <button
                type="button"
                onClick={() => setCursorStack([])}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>First</span>
              </button>
            )}
            <button
              type="button"
              disabled={cursorStack.length === 0}
              onClick={() => setCursorStack((prev) => prev.slice(0, -1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Previous</span>
            </button>
            <button
              type="button"
              disabled={!pagination?.hasMore || !pagination?.nextCursor}
              onClick={() => {
                if (pagination?.nextCursor) {
                  setCursorStack((prev) => [...prev, pagination.nextCursor!]);
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <span>Next</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
