import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, RotateCcw, ShieldCheck } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { AuditLogsResponse } from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";

export function AdminAuditLogsPage() {
  const { user } = useAuth();
  const [actionFilter, setActionFilter] = useState("");
  const [entityTypeFilter, setEntityTypeFilter] = useState("");
  const [cursorStack, setCursorStack] = useState<string[]>([]);

  const activeCursor =
    cursorStack.length > 0 ? cursorStack[cursorStack.length - 1] : undefined;

  const params = new URLSearchParams();
  params.set("limit", "25");
  if (actionFilter.trim()) params.set("action", actionFilter.trim());
  if (entityTypeFilter.trim()) params.set("entityType", entityTypeFilter.trim());
  if (activeCursor) params.set("cursor", activeCursor);

  const auditQuery = useQuery({
    queryKey: [
      "audit-logs",
      user?.organisationId,
      actionFilter.trim(),
      entityTypeFilter.trim(),
      activeCursor ?? null,
    ],
    queryFn: () =>
      apiRequest<AuditLogsResponse>(`/api/v1/admin/audit-logs?${params.toString()}`),
  });

  const logs = auditQuery.data?.auditLogs ?? [];
  const pagination = auditQuery.data?.pagination;

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2.5">
        <ShieldCheck className="h-6 w-6 text-slate-800" aria-hidden="true" />
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Organisation Audit Logs
          </h1>
          <p className="text-sm text-slate-600">
            Tenant-scoped record of administrative and security events with redacted
            secrets
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => {
            setActionFilter(e.target.value);
            setCursorStack([]);
          }}
          placeholder="Filter by exact action (e.g. TICKET_MERGED)"
          aria-label="Filter by audit action"
          className="min-w-[220px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
        />
        <input
          type="text"
          value={entityTypeFilter}
          onChange={(e) => {
            setEntityTypeFilter(e.target.value);
            setCursorStack([]);
          }}
          placeholder="Filter by entityType (e.g. Ticket)"
          aria-label="Filter by entity type"
          className="min-w-[200px] flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
        />
      </div>

      {auditQuery.error ? <ErrorBanner error={auditQuery.error} /> : null}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {auditQuery.isLoading ? (
          <div className="space-y-2 p-5">
            <div className="h-10 animate-pulse rounded bg-slate-100" />
            <div className="h-10 animate-pulse rounded bg-slate-100" />
          </div>
        ) : logs.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-500">
            No audit log entries match the current filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Timestamp</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Entity</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Request ID</th>
                  <th className="px-4 py-3">Metadata</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-600">
                      {new Date(entry.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                      {entry.action}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      <span className="font-medium">{entry.entityType}</span>
                      <span className="ml-1.5 font-mono text-[11px] text-slate-500">
                        {entry.entityId}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {entry.actorRole ?? "SYSTEM"}{" "}
                      {entry.actorId ? (
                        <span className="font-mono text-[11px] text-slate-500">
                          ({entry.actorId})
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-slate-500">
                      {entry.requestId ?? "—"}
                    </td>
                    <td className="max-w-xs truncate px-4 py-3 font-mono text-[11px] text-slate-600">
                      {entry.metadata ? JSON.stringify(entry.metadata) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
          <span>
            Page {cursorStack.length + 1} · {logs.length} entry(ies)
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
