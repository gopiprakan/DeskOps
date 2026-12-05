import React, { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  GitMerge,
  History,
  Thermometer,
  UserCheck,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useRealtime } from "../context/RealtimeContext";
import { apiRequest } from "../lib/api-client";
import {
  canAssignTicket,
  canMergeTickets,
  getPermittedStatusTransitions,
} from "../lib/permissions";
import {
  TicketDetailResponse,
  TicketHistoryResponse,
  TicketStatus,
  TicketsListResponse,
} from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";
import { PriorityBadge, RoleBadge, StatusBadge } from "../components/StatusBadge";
import { CommentsSection } from "../components/CommentsSection";
import { WatchersSection } from "../components/WatchersSection";
import { AttachmentsSection } from "../components/AttachmentsSection";
import { MergeTicketSection } from "../components/MergeTicketSection";

export function TicketDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { joinTicket, leaveTicket } = useRealtime();
  const queryClient = useQueryClient();

  const [statusNote, setStatusNote] = useState("");
  const [technicianId, setTechnicianId] = useState("");

  useEffect(() => {
    if (!id) return;
    joinTicket(id);
    return () => {
      leaveTicket(id);
    };
  }, [id, joinTicket, leaveTicket]);

  const ticketQuery = useQuery({
    queryKey: ["ticket", id],
    queryFn: () => apiRequest<TicketDetailResponse>(`/api/v1/tickets/${id}`),
    enabled: Boolean(id),
  });

  const historyQuery = useQuery({
    queryKey: ["ticket-history", id],
    queryFn: () =>
      apiRequest<TicketHistoryResponse>(`/api/v1/tickets/${id}/history`),
    enabled: Boolean(id),
  });

  // Discover real technicians already assigned in org tickets for quick selection
  const orgTicketsQuery = useQuery({
    queryKey: ["tickets", "tech-discovery", user?.organisationId],
    queryFn: () => apiRequest<TicketsListResponse>("/api/v1/tickets?limit=50"),
    enabled: Boolean(user && canAssignTicket(user.role)),
  });

  const knownTechnicians = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of orgTicketsQuery.data?.tickets ?? []) {
      if (t.assignedTo) {
        map.set(t.assignedTo.id, t.assignedTo.name);
      }
    }
    return Array.from(map.entries()).map(([techId, name]) => ({
      id: techId,
      name,
    }));
  }, [orgTicketsQuery.data]);

  const statusMutation = useMutation({
    mutationFn: (payload: { status: TicketStatus; note?: string }) =>
      apiRequest(`/api/v1/tickets/${id}/status`, {
        method: "PATCH",
        body: payload,
      }),
    onSuccess: () => {
      setStatusNote("");
      void queryClient.invalidateQueries({ queryKey: ["ticket", id] });
      void queryClient.invalidateQueries({ queryKey: ["ticket-history", id] });
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
  });

  const assignMutation = useMutation({
    mutationFn: (techId: string) =>
      apiRequest(`/api/v1/tickets/${id}/assign`, {
        method: "PATCH",
        body: { technicianId: techId },
      }),
    onSuccess: () => {
      setTechnicianId("");
      void queryClient.invalidateQueries({ queryKey: ["ticket", id] });
      void queryClient.invalidateQueries({ queryKey: ["ticket-history", id] });
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    },
  });

  if (!id || !user) return null;

  if (ticketQuery.isLoading) {
    return (
      <div className="space-y-4">
        <div className="h-24 animate-pulse rounded-xl bg-slate-200" />
        <div className="h-64 animate-pulse rounded-xl bg-slate-200" />
      </div>
    );
  }

  if (ticketQuery.error) {
    return (
      <div className="space-y-4">
        <Link
          to="/tickets"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Tickets</span>
        </Link>
        <ErrorBanner error={ticketQuery.error} />
      </div>
    );
  }

  const ticket = ticketQuery.data?.ticket;
  if (!ticket) return null;

  const permittedTransitions = getPermittedStatusTransitions({
    role: user.role,
    userId: user.id,
    ticket: {
      status: ticket.status,
      createdById: ticket.createdById,
      assignedToId: ticket.assignedToId,
      mergedIntoTicketId: ticket.mergedIntoTicketId,
    },
  });

  const canShowAssign =
    canAssignTicket(user.role) &&
    ticket.status === "TRIAGED" &&
    !ticket.mergedIntoTicketId;

  const handleAssignSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!technicianId.trim()) return;
    assignMutation.mutate(technicianId.trim());
  };

  return (
    <div className="space-y-6">
      <div>
        <Link
          to="/tickets"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to Tickets</span>
        </Link>

        <div className="mt-2 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {ticket.title}
            </h1>
            <p className="mt-1 font-mono text-xs text-slate-500">{ticket.id}</p>
          </div>
          <div className="flex items-center gap-2">
            <PriorityBadge priority={ticket.priority} />
            <StatusBadge status={ticket.status} />
          </div>
        </div>
      </div>

      {ticket.mergedIntoTicketId && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <div className="flex items-center gap-2">
            <GitMerge className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              This duplicate ticket was merged into{" "}
              <span className="font-mono font-semibold">
                {ticket.mergedIntoTicketId}
              </span>
              .
            </span>
          </div>
          <Link
            to={`/tickets/${ticket.mergedIntoTicketId}`}
            className="inline-flex items-center gap-1 font-semibold underline"
          >
            <span>Open Target Ticket</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left Column: Description, Actions, Comments, Timeline */}
        <div className="space-y-6 lg:col-span-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <h2 className="text-sm font-semibold text-slate-900">Description</h2>
            <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-800">
              {ticket.description}
            </p>

            {ticket.isTemperatureControlled && (
              <div className="flex flex-wrap items-center gap-4 rounded-lg border border-indigo-200 bg-indigo-50/70 px-4 py-3 text-xs text-indigo-950">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Thermometer className="h-4 w-4" aria-hidden="true" />
                  <span>Temperature Controlled</span>
                </div>
                <span>Zone: {ticket.temperatureZone ?? "—"}</span>
                <span>Initial Reading: {ticket.temperatureReading ?? "—"} °C</span>
              </div>
            )}
          </section>

          {/* Status Transitions / Reopening */}
          {permittedTransitions.length > 0 && (
            <section
              aria-labelledby="status-actions-heading"
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
            >
              <h2
                id="status-actions-heading"
                className="text-sm font-semibold text-slate-900"
              >
                Workflow Actions
              </h2>

              {statusMutation.error ? <ErrorBanner error={statusMutation.error} /> : null}

              <div>
                <label
                  htmlFor="status-note"
                  className="block text-xs font-medium text-slate-600"
                >
                  Transition Note (Optional)
                </label>
                <input
                  id="status-note"
                  type="text"
                  value={statusNote}
                  onChange={(e) => setStatusNote(e.target.value)}
                  placeholder="Optional audit note for this transition..."
                  className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {permittedTransitions.map((nextStatus) => {
                  const isReopen =
                    ticket.status === "RESOLVED" && nextStatus === "IN_PROGRESS";
                  const label = isReopen
                    ? "Reopen Ticket (IN PROGRESS)"
                    : `Move to ${nextStatus.replace("_", " ")}`;
                  return (
                    <button
                      key={nextStatus}
                      type="button"
                      disabled={statusMutation.isPending}
                      onClick={() =>
                        statusMutation.mutate({
                          status: nextStatus,
                          ...(statusNote.trim() ? { note: statusNote.trim() } : {}),
                        })
                      }
                      className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors disabled:opacity-60 ${
                        isReopen
                          ? "border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100"
                          : "bg-slate-900 text-white hover:bg-slate-800"
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {/* Assignment Panel */}
          {canShowAssign && (
            <section
              aria-labelledby="assign-heading"
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
            >
              <div className="flex items-center gap-2">
                <UserCheck className="h-4 w-4 text-slate-600" aria-hidden="true" />
                <h2 id="assign-heading" className="text-sm font-semibold text-slate-900">
                  Assign Technician
                </h2>
              </div>

              {assignMutation.error ? <ErrorBanner error={assignMutation.error} /> : null}

              {knownTechnicians.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {knownTechnicians.map((tech) => (
                    <button
                      key={tech.id}
                      type="button"
                      onClick={() => setTechnicianId(tech.id)}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100"
                    >
                      {tech.name} ({tech.id.slice(0, 8)}…)
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleAssignSubmit} className="flex flex-wrap gap-2.5">
                <input
                  type="text"
                  value={technicianId}
                  onChange={(e) => setTechnicianId(e.target.value)}
                  placeholder="Enter Technician User ID"
                  aria-label="Technician User ID"
                  className="min-w-[240px] flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={assignMutation.isPending || !technicianId.trim()}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {assignMutation.isPending ? "Assigning..." : "Assign"}
                </button>
              </form>
            </section>
          )}

          <CommentsSection ticketId={ticket.id} />

          <AttachmentsSection
            ticketId={ticket.id}
            disabled={Boolean(ticket.mergedIntoTicketId)}
          />

          {/* Chronological Event Timeline */}
          <section
            aria-labelledby="history-heading"
            className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
          >
            <div className="flex items-center gap-2">
              <History className="h-4 w-4 text-slate-600" aria-hidden="true" />
              <h2 id="history-heading" className="text-base font-semibold text-slate-900">
                Chronological Event History
              </h2>
            </div>

            {historyQuery.error ? <ErrorBanner error={historyQuery.error} /> : null}

            {historyQuery.isLoading ? (
              <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
            ) : (
              <ol className="space-y-3 border-l-2 border-slate-200 pl-4">
                {(historyQuery.data?.events ?? []).map((ev) => (
                  <li key={ev.id} className="relative text-sm">
                    <span
                      className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-slate-600"
                      aria-hidden="true"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900">
                          {ev.actor.name}
                        </span>
                        <RoleBadge role={ev.actor.role} />
                        <span className="font-mono text-xs text-slate-600">
                          {ev.fromStatus ?? "CREATED"} → {ev.toStatus}
                        </span>
                      </div>
                      <time className="text-xs text-slate-500">
                        {new Date(ev.createdAt).toLocaleString()}
                      </time>
                    </div>
                    {ev.note && (
                      <p className="mt-1 text-xs text-slate-600">{ev.note}</p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>

        {/* Right Sidebar: Metadata & Watchers */}
        <div className="space-y-6">
          <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 text-sm">
            <h2 className="text-sm font-semibold text-slate-900">Ticket Details</h2>
            <dl className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Property</dt>
                <dd className="text-right font-medium text-slate-900">
                  {ticket.property.name}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Unit</dt>
                <dd className="text-right font-medium text-slate-900">
                  {ticket.unit.unitNumber}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Created By</dt>
                <dd className="text-right font-medium text-slate-900">
                  {ticket.createdBy.name}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Assigned Tech</dt>
                <dd className="text-right font-medium text-slate-900">
                  {ticket.assignedTo ? ticket.assignedTo.name : "Unassigned"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Required Skill</dt>
                <dd className="text-right font-medium text-slate-900">
                  {ticket.requiredSkill ? ticket.requiredSkill.name : "None"}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-slate-500">Created At</dt>
                <dd className="text-right text-slate-700">
                  {new Date(ticket.createdAt).toLocaleString()}
                </dd>
              </div>
              {ticket.resolvedAt && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Resolved At</dt>
                  <dd className="text-right text-slate-700">
                    {new Date(ticket.resolvedAt).toLocaleString()}
                  </dd>
                </div>
              )}
              {ticket.closedAt && (
                <div className="flex justify-between gap-2">
                  <dt className="text-slate-500">Closed At</dt>
                  <dd className="text-right text-slate-700">
                    {new Date(ticket.closedAt).toLocaleString()}
                  </dd>
                </div>
              )}
            </dl>
          </section>

          <WatchersSection ticketId={ticket.id} />

          {canMergeTickets(user.role) &&
            ticket.status !== "CLOSED" &&
            !ticket.mergedIntoTicketId && (
              <MergeTicketSection targetTicketId={ticket.id} />
            )}
        </div>
      </div>
    </div>
  );
}
