import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, BellOff, Users } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { WatchersListResponse } from "../types/api";
import { ErrorBanner } from "./ErrorBanner";
import { RoleBadge } from "./StatusBadge";

export function WatchersSection({ ticketId }: { ticketId: string }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();

  const watchersQuery = useQuery({
    queryKey: ["ticket-watchers", ticketId],
    queryFn: () =>
      apiRequest<WatchersListResponse>(`/api/v1/tickets/${ticketId}/watchers`),
  });

  const watchMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/tickets/${ticketId}/watchers`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["ticket-watchers", ticketId] });
    },
  });

  const unwatchMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/v1/tickets/${ticketId}/watchers`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["ticket-watchers", ticketId] });
    },
  });

  const watchers = watchersQuery.data?.watchers ?? [];
  const isWatching = Boolean(
    user && watchers.some((w) => w.userId === user.id)
  );

  return (
    <section
      aria-labelledby="watchers-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <h2 id="watchers-heading" className="text-sm font-semibold text-slate-900">
            Watchers ({watchers.length})
          </h2>
        </div>

        <button
          type="button"
          disabled={watchMutation.isPending || unwatchMutation.isPending}
          onClick={() =>
            isWatching ? unwatchMutation.mutate() : watchMutation.mutate()
          }
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-60 ${
            isWatching
              ? "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
              : "bg-slate-900 text-white hover:bg-slate-800"
          }`}
        >
          {isWatching ? (
            <>
              <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Unwatch</span>
            </>
          ) : (
            <>
              <Bell className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Watch Ticket</span>
            </>
          )}
        </button>
      </div>

      {watchersQuery.error ? <ErrorBanner error={watchersQuery.error} /> : null}
      {watchMutation.error ? <ErrorBanner error={watchMutation.error} /> : null}
      {unwatchMutation.error ? <ErrorBanner error={unwatchMutation.error} /> : null}

      {watchersQuery.isLoading ? (
        <div className="h-10 animate-pulse rounded-lg bg-slate-100" />
      ) : watchers.length === 0 ? (
        <p className="text-xs text-slate-500">No users watching this ticket.</p>
      ) : (
        <ul className="space-y-2">
          {watchers.map((w) => (
            <li
              key={w.userId}
              className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
            >
              <span className="font-medium text-slate-800">{w.user.name}</span>
              <RoleBadge role={w.user.role} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
