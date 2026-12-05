import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../lib/api-client";
import {
  getStoredSession,
  setStoredSession,
  subscribeAuthSession,
} from "../lib/auth-storage";
import { AuthSession, AuthUser, LoginResponse } from "../types/api";

interface AuthContextValue {
  session: AuthSession | null;
  user: AuthUser | null;
  isAuthenticated: boolean;
  login: (input: {
    organisationId: string;
    email: string;
    password: string;
  }) => Promise<AuthUser>;
  logout: (allSessions?: boolean) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<AuthSession | null>(() => getStoredSession());

  useEffect(() => {
    return subscribeAuthSession((next) => {
      setSession(next);
      if (!next) {
        queryClient.clear();
      }
    });
  }, [queryClient]);

  const login = useCallback(
    async (input: { organisationId: string; email: string; password: string }) => {
      const data = await apiRequest<LoginResponse>("/api/v1/auth/login", {
        method: "POST",
        skipAuth: true,
        body: {
          organisationId: input.organisationId.trim(),
          email: input.email.trim(),
          password: input.password,
        },
      });

      const nextSession: AuthSession = {
        accessToken: data.accessToken,
        refreshToken: data.refreshToken,
        user: data.user,
      };
      setStoredSession(nextSession);
      return data.user;
    },
    []
  );

  const logout = useCallback(
    async (allSessions = false) => {
      const current = getStoredSession();
      try {
        if (current?.accessToken) {
          await apiRequest("/api/v1/auth/logout", {
            method: "POST",
            body: {
              refreshToken: current.refreshToken,
              allSessions,
            },
          });
        }
      } catch {
        // Clear local session even if server session already expired or was revoked
      } finally {
        setStoredSession(null);
        queryClient.clear();
      }
    },
    [queryClient]
  );

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        isAuthenticated: Boolean(session?.accessToken && session?.user),
        login,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
