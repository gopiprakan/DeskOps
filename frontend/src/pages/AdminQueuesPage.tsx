import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, RefreshCw, RotateCw } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { FailedJobsResponse, ManagedQueueName } from "../types/api";
import { ErrorBanner } from "../components/ErrorBanner";

export function AdminQueuesPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [queueName, setQueueName] = useState<ManagedQueueName>("attachments");
  const [replaySuccess, setReplaySuccess] = useState<string | null>(null);

  const failedQuery = useQuery({
    queryKey: ["admin-failed-jobs", user?.organisationId, queueName],
    queryFn: () =>
      apiRequest<FailedJobsResponse>(
        `/api/v1/admin/queues/failed?queue=${queueName}`
      ),
  });

  const replayMutation = useMutation({
    mutationFn: (jobId: string) =>
      apiRequest<{ message: string; jobId: string }>(
        `/api/v1/admin/queues/${queueName}/jobs/${encodeURIComponent(jobId)}/replay`,
        {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
        }
      ),
    onSuccess: (res) => {
      setReplaySuccess(`Replayed job ${res.jobId} successfully.`);
      void queryClient.invalidateQueries({ queryKey: ["admin-failed-jobs"] });
      void queryClient.invalidateQueries({ queryKey: ["audit-logs"] });
    },
  });

  const jobs = failedQuery.data?.jobs ?? [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Activity className="h-6 w-6 text-slate-800" aria-hidden="true" />
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Failed Background Jobs
            </h1>
            <p className="text-sm text-slate-600">
              Inspect and replay tenant-scoped BullMQ jobs safely
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void failedQuery.refetch()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      <div className="flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        {(["attachments", "attachments-dlq"] as ManagedQueueName[]).map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => {
              setQueueName(q);
              setReplaySuccess(null);
            }}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
              queueName === q
                ? "bg-slate-900 text-white"
                : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
            }`}
          >
            {q}
          </button>
        ))}
      </div>

      {replaySuccess && (
        <div
          role="status"
          className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-950"
        >
          {replaySuccess}
        </div>
      )}

      {failedQuery.error ? <ErrorBanner error={failedQuery.error} /> : null}
      {replayMutation.error ? <ErrorBanner error={replayMutation.error} /> : null}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {failedQuery.isLoading ? (
          <div className="h-28 animate-pulse bg-slate-100 p-5" />
        ) : jobs.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-500">
            No failed jobs found in queue{" "}
            <span className="font-mono font-semibold">{queueName}</span> for your
            organisation.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Job ID</th>
                  <th className="px-4 py-3">Attachment ID</th>
                  <th className="px-4 py-3">State</th>
                  <th className="px-4 py-3">Attempts</th>
                  <th className="px-4 py-3">Failure Reason</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {jobs.map((job) => (
                  <tr key={job.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                      {job.id}
                    </td>
                    <td className="px-4 py-3 font-mono text-slate-700">
                      {job.data.attachmentId ?? "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-900">
                        {job.state}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {job.attemptsMade}
                    </td>
                    <td className="max-w-sm truncate px-4 py-3 text-slate-600">
                      {job.failedReason ?? "—"}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        disabled={replayMutation.isPending}
                        onClick={() => replayMutation.mutate(job.id)}
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Replay</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
