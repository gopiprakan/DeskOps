import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { Eye, Lock, MessageSquare, Send } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { apiRequest } from "../lib/api-client";
import { canPostInternalComment } from "../lib/permissions";
import { CommentVisibility, CommentsListResponse } from "../types/api";
import { ErrorBanner } from "./ErrorBanner";
import { RoleBadge } from "./StatusBadge";

const commentSchema = z.object({
  body: z
    .string()
    .trim()
    .min(1, "Comment cannot be empty")
    .max(5000, "Comment cannot exceed 5000 characters"),
  visibility: z.enum(["PUBLIC", "INTERNAL"]),
  temperatureReading: z
    .string()
    .trim()
    .optional()
    .refine(
      (val) => {
        if (!val) return true;
        const num = Number(val);
        return Number.isFinite(num) && num >= -9999.99 && num <= 9999.99;
      },
      { message: "Temperature reading must be between -9999.99 and 9999.99" }
    ),
});

export function CommentsSection({ ticketId, isTemperatureControlled = false }: { ticketId: string; isTemperatureControlled?: boolean }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const allowInternal = user ? canPostInternalComment(user.role) : false;

  const [body, setBody] = useState("");
  const [visibility, setVisibility] = useState<CommentVisibility>("PUBLIC");
  const [isFollowUpCheck, setIsFollowUpCheck] = useState(false);
  const [temperatureReading, setTemperatureReading] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const commentsQuery = useQuery({
    queryKey: ["ticket-comments", ticketId],
    queryFn: () =>
      apiRequest<CommentsListResponse>(`/api/v1/tickets/${ticketId}/comments`),
  });

  const addMutation = useMutation({
    mutationFn: (payload: {
      body: string;
      visibility: CommentVisibility;
      temperatureReading?: number;
      isFollowUpCheck?: boolean;
    }) =>
      apiRequest(`/api/v1/tickets/${ticketId}/comments`, {
        method: "POST",
        idempotencyKey: crypto.randomUUID(),
        body: payload,
      }),
    onSuccess: (_data, variables) => {
      setBody((prev) => (prev.trim() === variables.body ? "" : prev));
      setTemperatureReading("");
      setIsFollowUpCheck(false);
      setVisibility("PUBLIC");
      setValidationError(null);
      void queryClient.invalidateQueries({ queryKey: ["ticket-comments", ticketId] });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const effectiveVisibility: CommentVisibility = allowInternal
      ? visibility
      : "PUBLIC";

    const parsed = commentSchema.safeParse({
      body,
      visibility: effectiveVisibility,
      temperatureReading,
    });

    if (!parsed.success) {
      setValidationError(parsed.error.issues[0]?.message || "Invalid comment");
      return;
    }

    if (isFollowUpCheck && !parsed.data.temperatureReading) {
      setValidationError("Enter a temperature reading for the follow-up check.");
      return;
    }
    setValidationError(null);
    addMutation.mutate({
      body: parsed.data.body,
      visibility: parsed.data.visibility,
      ...(isFollowUpCheck && { isFollowUpCheck: true }),
      ...(parsed.data.temperatureReading
        ? { temperatureReading: Number(parsed.data.temperatureReading) }
        : {}),
    });
  };

  const comments = commentsQuery.data?.comments ?? [];

  return (
    <section
      aria-labelledby="comments-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <h2 id="comments-heading" className="text-base font-semibold text-slate-900">
            Comments ({comments.length})
          </h2>
        </div>
      </div>

      {commentsQuery.error ? <ErrorBanner error={commentsQuery.error} /> : null}

      {commentsQuery.isLoading ? (
        <div className="space-y-2">
          <div className="h-14 animate-pulse rounded-lg bg-slate-100" />
          <div className="h-14 animate-pulse rounded-lg bg-slate-100" />
        </div>
      ) : comments.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
          No comments recorded on this ticket yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {comments.map((c) => {
            const isInternal = c.visibility === "INTERNAL";
            return (
              <li
                key={c.id}
                className={`rounded-lg border p-3.5 text-sm ${
                  isInternal
                    ? "border-amber-200 bg-amber-50/70"
                    : "border-slate-200 bg-slate-50/50"
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">
                      {c.author.name}
                    </span>
                    <RoleBadge role={c.author.role} />
                    <span
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                        isInternal
                          ? "bg-amber-200/80 text-amber-950"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {isInternal ? (
                        <Lock className="h-3 w-3" aria-hidden="true" />
                      ) : (
                        <Eye className="h-3 w-3" aria-hidden="true" />
                      )}
                      {c.visibility}
                    </span>
                  </div>
                  <time className="text-xs text-slate-500">
                    {new Date(c.createdAt).toLocaleString()}
                  </time>
                </div>
                <p className="mt-2 whitespace-pre-wrap text-slate-800">{c.body}</p>
                {c.temperatureReading !== null && c.temperatureReading !== undefined && (
                  <p className="mt-1.5 font-mono text-xs text-indigo-800">
                    {c.isFollowUpCheck ? "Follow-up temperature" : "Recorded temperature"}: {c.temperatureReading} °C
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-3 border-t border-slate-200 pt-4">
        {addMutation.error ? <ErrorBanner error={addMutation.error} /> : null}
        {validationError && (
          <p className="text-xs font-medium text-red-700" role="alert">
            {validationError}
          </p>
        )}

        <div>
          <label
            htmlFor="comment-body"
            className="block text-xs font-semibold uppercase tracking-wider text-slate-600"
          >
            Add Comment
          </label>
          <textarea
            id="comment-body"
            rows={3}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write an update or diagnostic note..."
            className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-sky-600 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            {allowInternal && (
              <div className="flex items-center gap-3 text-xs font-medium text-slate-700">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    name="comment-visibility"
                    value="PUBLIC"
                    checked={visibility === "PUBLIC"}
                    onChange={() => setVisibility("PUBLIC")}
                  />
                  <span>PUBLIC (visible to resident)</span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-amber-900">
                  <input
                    type="radio"
                    name="comment-visibility"
                    value="INTERNAL"
                    checked={visibility === "INTERNAL"}
                    onChange={() => setVisibility("INTERNAL")}
                  />
                  <span>INTERNAL (staff only)</span>
                </label>
              </div>
            )}

            {isTemperatureControlled && allowInternal && (
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={isFollowUpCheck}
                  onChange={(event) => setIsFollowUpCheck(event.target.checked)} />
                Follow-up temperature check
              </label>
            )}
            <input
              type="number"
              step="0.01"
              value={temperatureReading}
              onChange={(e) => setTemperatureReading(e.target.value)}
              placeholder="Optional temp °C"
              aria-label="Optional temperature reading"
              className="w-36 rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-sky-600 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={addMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{addMutation.isPending ? "Posting..." : "Post Comment"}</span>
          </button>
        </div>
      </form>
    </section>
  );
}
