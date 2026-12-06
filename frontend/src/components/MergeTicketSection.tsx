import React, { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { GitMerge } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { MergeTicketResponse, TicketsListResponse } from "../types/api";
import { ErrorBanner } from "./ErrorBanner";

export function MergeTicketSection({ targetTicketId }: { targetTicketId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const [duplicateTicketId, setDuplicateTicketId] = useState("");
  const [note, setNote] = useState("");
  const [mergeSummary, setMergeSummary] = useState<MergeTicketResponse | null>(null);

  const candidatesQuery = useQuery({
    queryKey: ["tickets", "merge-candidates", user?.organisationId, targetTicketId],
    queryFn: () => apiRequest<TicketsListResponse>("/api/v1/tickets?limit=50"),
    enabled: Boolean(user),
  });

  const candidates = useMemo(
    () =>
      (candidatesQuery.data?.tickets ?? []).filter(
        (t) =>
          t.id !== targetTicketId &&
          t.status !== "CLOSED" &&
          !t.mergedIntoTicketId
      ),
    [candidatesQuery.data, targetTicketId]
  );

  const mergeMutation = useMutation({
    mutationFn: (payload: { duplicateTicketId: string; note?: string }) =>
      apiRequest<MergeTicketResponse>(
        `/api/v1/tickets/${targetTicketId}/merge`,
        {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
          body: payload,
        }
      ),
    onSuccess: (res) => {
      setMergeSummary(res);
      setDuplicateTicketId("");
      setNote("");
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
      void queryClient.invalidateQueries({ queryKey: ["ticket", targetTicketId] });
      void queryClient.invalidateQueries({
        queryKey: ["ticket-history", targetTicketId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["ticket-comments", targetTicketId],
      });
      void queryClient.invalidateQueries({
        queryKey: ["ticket-watchers", targetTicketId],
      });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!duplicateTicketId.trim()) return;
    mergeMutation.mutate({
      duplicateTicketId: duplicateTicketId.trim(),
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  return (
    <section
      aria-labelledby="merge-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
    >
      <div className="flex items-center gap-2">
        <GitMerge className="h-4 w-4 text-slate-600" aria-hidden="true" />
        <h2 id="merge-heading" className="text-sm font-semibold text-slate-900">
          Merge Duplicate Ticket (CR-1)
        </h2>
      </div>
      <p className="text-xs text-slate-500">
        Closes the duplicate ticket and transfers its comments and deduplicated
        watchers into this ticket atomically.
      </p>

      {mergeMutation.error ? <ErrorBanner error={mergeMutation.error} /> : null}

      {mergeSummary && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-950"
        >
          Merged duplicate{" "}
          <span className="font-mono font-semibold">
            {mergeSummary.duplicateTicketId}
          </span>
          : {mergeSummary.commentsTransferred} comment(s) transferred,{" "}
          {mergeSummary.watchersTransferred} watcher(s) moved,{" "}
          {mergeSummary.watchersDeduplicated} deduplicated.
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        {candidates.length > 0 && (
          <div>
            <label
              htmlFor="duplicate-candidate-select"
              className="block text-xs font-medium text-slate-700"
            >
              Select Open Ticket in Organisation
            </label>
            <select
              id="duplicate-candidate-select"
              value={duplicateTicketId}
              onChange={(e) => setDuplicateTicketId(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            >
              <option value="">Choose duplicate ticket…</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title} ({c.status} · {c.id})
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label
            htmlFor="duplicate-ticket-id"
            className="block text-xs font-medium text-slate-700"
          >
            Duplicate Ticket ID
          </label>
          <input
            id="duplicate-ticket-id"
            type="text"
            value={duplicateTicketId}
            onChange={(e) => setDuplicateTicketId(e.target.value)}
            placeholder="Paste duplicate ticket ID"
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="merge-note"
            className="block text-xs font-medium text-slate-700"
          >
            Merge Note (Optional)
          </label>
          <input
            id="merge-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Reason for merge"
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <button
          type="submit"
          disabled={mergeMutation.isPending || !duplicateTicketId.trim()}
          className="w-full rounded-lg border border-slate-300 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {mergeMutation.isPending ? "Merging..." : "Merge Duplicate Into This Ticket"}
        </button>
      </form>
    </section>
  );
}
