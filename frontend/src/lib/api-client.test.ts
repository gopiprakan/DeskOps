import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ApiClientError,
  apiRequest,
  resetRefreshFlightForTests,
} from "./api-client";
import { getStoredSession, setStoredSession, subscribeAuthSession } from "./auth-storage";

describe("apiRequest and single-flight refresh rotation", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetRefreshFlightForTests();
    window.localStorage.clear();
  });

  it("rotates refresh tokens once across concurrent 401 requests and retries safely", async () => {
    setStoredSession({
      accessToken: "expired-access",
      refreshToken: "rt-initial-1",
      user: {
        id: "u-1",
        name: "Admin",
        email: "admin@example.com",
        role: "ADMIN",
        organisationId: "org-1",
      },
    });

    let refreshCount = 0;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const url = String(input);
        if (url.endsWith("/api/v1/auth/refresh")) {
          refreshCount += 1;
          await new Promise((r) => setTimeout(r, 20));
          return new Response(
            JSON.stringify({
              accessToken: "fresh-access-2",
              refreshToken: "rt-rotated-2",
              tokenType: "Bearer",
              expiresIn: 900,
              refreshExpiresIn: 604800,
              user: {
                id: "u-1",
                name: "Admin",
                email: "admin@example.com",
                role: "ADMIN",
                organisationId: "org-1",
              },
            }),
            { status: 200 }
          );
        }

        const authHeader = (init?.headers as Record<string, string>)?.Authorization;
        if (authHeader === "Bearer expired-access") {
          return new Response(
            JSON.stringify({
              message: "Unauthorized",
              error: { code: "UNAUTHORIZED", message: "Expired", requestId: "r-1" },
            }),
            { status: 401 }
          );
        }

        return new Response(JSON.stringify({ tickets: [], count: 0 }), {
          status: 200,
        });
      });

    const [a, b, c] = await Promise.all([
      apiRequest<{ count: number }>("/api/v1/tickets"),
      apiRequest<{ count: number }>("/api/v1/tickets"),
      apiRequest<{ count: number }>("/api/v1/tickets"),
    ]);

    expect(a.count).toBe(0);
    expect(b.count).toBe(0);
    expect(c.count).toBe(0);
    expect(refreshCount).toBe(1);
    expect(fetchSpy).toHaveBeenCalled();
    expect(getStoredSession()?.accessToken).toBe("fresh-access-2");
    expect(getStoredSession()?.refreshToken).toBe("rt-rotated-2");
  });

  it("clears stored session when refresh fails and exposes ApiClientError requestId & code", async () => {
    setStoredSession({
      accessToken: "expired-access",
      refreshToken: "rt-revoked",
      user: {
        id: "u-1",
        name: "Admin",
        email: "admin@example.com",
        role: "ADMIN",
        organisationId: "org-1",
      },
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (String(input).endsWith("/api/v1/auth/refresh")) {
        return new Response(
          JSON.stringify({ message: "Refresh token reuse detected" }),
          { status: 401 }
        );
      }
      return new Response(
        JSON.stringify({
          message: "Unauthorized",
          error: {
            code: "UNAUTHORIZED",
            message: "Invalid or expired token",
            requestId: "req-auth-9",
          },
        }),
        { status: 401 }
      );
    });

    await expect(apiRequest("/api/v1/tickets")).rejects.toMatchObject({
      name: "ApiClientError",
      status: 401,
      code: "UNAUTHORIZED",
      requestId: "req-auth-9",
    } satisfies Partial<ApiClientError>);

    expect(getStoredSession()).toBeNull();
  });

  it("reuses fresh tokens already rotated by another tab instead of replaying stale refresh token", async () => {
    const { refreshSessionSingleFlight } = await import("./api-client");

    setStoredSession({
      accessToken: "fresh-from-tab-1",
      refreshToken: "rt-tab-1",
      user: {
        id: "u-1",
        name: "Admin",
        email: "admin@example.com",
        role: "ADMIN",
        organisationId: "org-1",
      },
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const result = await refreshSessionSingleFlight("expired-before-tab-1");

    expect(result?.accessToken).toBe("fresh-from-tab-1");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("notifies subscribers on cross-tab storage removal (logout sync)", () => {
    const events: Array<unknown> = [];
    const unsubscribe = subscribeAuthSession((s) => events.push(s));

    window.localStorage.removeItem("deskops.auth.session");
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "deskops.auth.session",
        newValue: null,
      })
    );

    expect(events).toContain(null);
    unsubscribe();
  });
});
