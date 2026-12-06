import { AlertCircle } from "lucide-react";
import { ApiClientError } from "../lib/api-client";

export function ErrorBanner({
  error,
  fallbackMessage = "Something went wrong. Please try again.",
}: {
  error: unknown;
  fallbackMessage?: string;
}) {
  if (!error) return null;

  const message =
    error instanceof Error && error.message ? error.message : fallbackMessage;
  const code = error instanceof ApiClientError ? error.code : undefined;
  const requestId = error instanceof ApiClientError ? error.requestId : undefined;

  return (
    <div
      role="alert"
      className="flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900"
    >
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-1">
        <p className="font-medium text-red-900">{message}</p>
        {(code || requestId) && (
          <p className="font-mono text-xs text-red-700">
            {code ? `Code: ${code}` : ""}
            {code && requestId ? " · " : ""}
            {requestId ? `Request ID: ${requestId}` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
