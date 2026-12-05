import { getStoredSession, setStoredSession } from "./auth-storage";
import { AuthSession, LoginResponse } from "../types/api";

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly requestId?: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

export function getApiBaseUrl(): string {
  const envUrl = import.meta.env.VITE_API_BASE_URL;
  if (typeof envUrl === "string" && envUrl.trim()) {
    return envUrl.trim().replace(/\/+$/, "");
  }
  return "";
}

function buildUrl(path: string): string {
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${getApiBaseUrl()}${normalized}`;
}

function parseApiError(
  status: number,
  body: unknown,
  headerRequestId?: string | null
): ApiClientError {
  if (typeof body === "object" && body !== null) {
    const rec = body as {
      message?: unknown;
      error?: {
        code?: unknown;
        message?: unknown;
        requestId?: unknown;
        details?: unknown;
      };
    };

    const code =
      typeof rec.error?.code === "string" && rec.error.code
        ? rec.error.code
        : `HTTP_${status}`;
    const message =
      typeof rec.error?.message === "string" && rec.error.message
        ? rec.error.message
        : typeof rec.message === "string" && rec.message
          ? rec.message
          : `Request failed with status ${status}`;
    const requestId =
      typeof rec.error?.requestId === "string"
        ? rec.error.requestId
        : headerRequestId || undefined;

    return new ApiClientError(status, code, message, requestId, rec.error?.details);
  }

  return new ApiClientError(
    status,
    `HTTP_${status}`,
    `Request failed with status ${status}`,
    headerRequestId || undefined
  );
}

let inFlightRefresh: Promise<AuthSession | null> | null = null;

async function withCrossTabRefreshLock<T>(work: () => Promise<T>): Promise<T> {
  if (
    typeof navigator !== "undefined" &&
    navigator.locks &&
    typeof navigator.locks.request === "function"
  ) {
    return navigator.locks.request("deskops-auth-refresh-lock", work);
  }
  return work();
}

/**
 * Single-flight + cross-tab lock refresh rotation prevents concurrent tabs or
 * parallel 401 retries from replaying a stale refresh token and triggering
 * backend refresh-token family revocation.
 */
export async function refreshSessionSingleFlight(
  staleAccessToken?: string
): Promise<AuthSession | null> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = withCrossTabRefreshLock(async () => {
    const latest = getStoredSession();
    if (!latest?.refreshToken) {
      return null;
    }

    // Another tab already rotated tokens while this caller awaited the lock
    if (staleAccessToken && latest.accessToken !== staleAccessToken) {
      return latest;
    }

    try {
      const response = await fetch(buildUrl("/api/v1/auth/refresh"), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          refreshToken: latest.refreshToken,
          organisationId: latest.user.organisationId,
        }),
      });

      if (!response.ok) {
        setStoredSession(null);
        return null;
      }

      const data = (await response.json()) as LoginResponse;
      const nextSession: AuthSession = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        user: data.user,
      };
      setStoredSession(nextSession);
      return nextSession;
    } catch {
      return null;
    }
  }).finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

export function resetRefreshFlightForTests(): void {
  inFlightRefresh = null;
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  idempotencyKey?: string;
  skipAuth?: boolean;
  signal?: AbortSignal;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const method = options.method ?? "GET";

  const executeFetch = async (accessToken?: string): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (accessToken) {
      headers["Authorization"] = `Bearer ${accessToken}`;
    }
    if (options.idempotencyKey) {
      headers["Idempotency-Key"] = options.idempotencyKey;
    }

    return fetch(buildUrl(path), {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  };

  const session = options.skipAuth ? null : getStoredSession();
  let response = await executeFetch(session?.accessToken);

  if (response.status === 401 && !options.skipAuth && session?.refreshToken) {
    const refreshed = await refreshSessionSingleFlight(session.accessToken);
    if (refreshed?.accessToken) {
      response = await executeFetch(refreshed.accessToken);
    }
  }

  const headerRequestId = response.headers.get("x-request-id");
  const text = await response.text();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!response.ok) {
    throw parseApiError(response.status, parsed, headerRequestId);
  }

  return parsed as T;
}
