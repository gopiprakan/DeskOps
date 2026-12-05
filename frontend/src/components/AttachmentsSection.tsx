import React, { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Paperclip, Upload } from "lucide-react";
import { apiRequest } from "../lib/api-client";
import {
  AttachmentDownloadResponse,
  AttachmentInitiateResponse,
  AttachmentItem,
  AttachmentState,
  AttachmentsListResponse,
} from "../types/api";
import { ErrorBanner } from "./ErrorBanner";

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "application/pdf",
]);
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const STATE_BADGES: Record<AttachmentState, string> = {
  PENDING: "bg-slate-100 text-slate-700",
  QUEUED: "bg-amber-100 text-amber-900",
  READY: "bg-emerald-100 text-emerald-900",
  FAILED: "bg-red-100 text-red-900",
};

function AttachmentPreview({
  ticketId,
  attachment,
}: {
  ticketId: string;
  attachment: AttachmentItem;
}) {
  const downloadQuery = useQuery({
    queryKey: ["attachment-download", ticketId, attachment.id],
    queryFn: () =>
      apiRequest<AttachmentDownloadResponse>(
        `/api/v1/tickets/${ticketId}/attachments/${attachment.id}/download`
      ),
    enabled: attachment.state === "READY",
    staleTime: 60_000,
  });

  if (attachment.state !== "READY") {
    return null;
  }

  if (downloadQuery.isLoading) {
    return <span className="text-xs text-slate-400">Loading preview…</span>;
  }

  if (!downloadQuery.data) {
    return null;
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-3">
      {downloadQuery.data.thumbnailUrl && (
        <img
          src={downloadQuery.data.thumbnailUrl}
          alt={`Thumbnail for ${attachment.filename}`}
          className="h-16 w-16 rounded-lg border border-slate-200 object-cover"
        />
      )}
      <a
        href={downloadQuery.data.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Download</span>
      </a>
    </div>
  );
}

export function AttachmentsSection({
  ticketId,
  disabled = false,
}: {
  ticketId: string;
  disabled?: boolean;
}) {
  const queryClient = useQueryClient();
  const [clientError, setClientError] = useState<string | null>(null);

  const attachmentsQuery = useQuery({
    queryKey: ["ticket-attachments", ticketId],
    queryFn: () =>
      apiRequest<AttachmentsListResponse>(`/api/v1/tickets/${ticketId}/attachments`),
    refetchInterval: (query) => {
      const items = query.state.data?.attachments ?? [];
      return items.some((a) => a.state === "PENDING" || a.state === "QUEUED")
        ? 2500
        : false;
    },
  });

  const uploadMutation = useMutation({
    mutationFn: async (file: File) => {
      const initiated = await apiRequest<AttachmentInitiateResponse>(
        `/api/v1/tickets/${ticketId}/attachments`,
        {
          method: "POST",
          idempotencyKey: crypto.randomUUID(),
          body: {
            filename: file.name,
            contentType: file.type,
            size: file.size,
          },
        }
      );

      const putResponse = await fetch(initiated.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": file.type,
        },
        body: file,
      });

      if (!putResponse.ok) {
        throw new Error(`Object storage upload failed (${putResponse.status})`);
      }

      await apiRequest(
        `/api/v1/tickets/${ticketId}/attachments/${initiated.id}/complete`,
        {
          method: "POST",
        }
      );
    },
    onSuccess: () => {
      setClientError(null);
      void queryClient.invalidateQueries({
        queryKey: ["ticket-attachments", ticketId],
      });
    },
  });

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (!ALLOWED_TYPES.has(file.type)) {
      setClientError("Only JPEG, PNG, and PDF files are supported.");
      return;
    }

    if (file.size < 1 || file.size > MAX_ATTACHMENT_BYTES) {
      setClientError("File size must be between 1 byte and 10 MiB.");
      return;
    }

    if (/[/\\\x00-\x1f]/.test(file.name)) {
      setClientError("Filename contains unsupported characters.");
      return;
    }

    setClientError(null);
    uploadMutation.mutate(file);
  };

  const attachments = attachmentsQuery.data?.attachments ?? [];

  return (
    <section
      aria-labelledby="attachments-heading"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Paperclip className="h-4 w-4 text-slate-600" aria-hidden="true" />
          <h2
            id="attachments-heading"
            className="text-base font-semibold text-slate-900"
          >
            Attachments ({attachments.length})
          </h2>
        </div>

        {!disabled && (
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50">
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {uploadMutation.isPending ? "Uploading..." : "Upload File"}
            </span>
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
              onChange={handleFileSelected}
              disabled={uploadMutation.isPending}
              className="sr-only"
            />
          </label>
        )}
      </div>

      <p className="text-xs text-slate-500">
        Supported types: JPEG, PNG, PDF (max 10 MiB). Uploads are verified and
        processed for thumbnails asynchronously.
      </p>

      {clientError && (
        <p role="alert" className="text-xs font-medium text-red-700">
          {clientError}
        </p>
      )}
      {attachmentsQuery.error ? <ErrorBanner error={attachmentsQuery.error} /> : null}
      {uploadMutation.error ? <ErrorBanner error={uploadMutation.error} /> : null}

      {attachmentsQuery.isLoading ? (
        <div className="h-14 animate-pulse rounded-lg bg-slate-100" />
      ) : attachments.length === 0 ? (
        <p className="rounded-lg border border-dashed border-slate-200 px-4 py-6 text-center text-xs text-slate-500">
          No attachments uploaded yet.
        </p>
      ) : (
        <ul className="space-y-3">
          {attachments.map((att) => (
            <li
              key={att.id}
              className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-sm"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <FileText className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
                  <span className="truncate font-medium text-slate-900">
                    {att.filename}
                  </span>
                  <span className="text-xs text-slate-500">
                    ({Math.max(1, Math.round(att.size / 1024))} KB)
                  </span>
                </div>
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                    STATE_BADGES[att.state]
                  }`}
                >
                  {att.state}
                </span>
              </div>
              <AttachmentPreview ticketId={ticketId} attachment={att} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
