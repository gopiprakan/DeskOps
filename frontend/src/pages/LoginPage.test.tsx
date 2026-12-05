import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext";
import { LoginPage } from "./LoginPage";

describe("LoginPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  function renderLogin() {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={["/login"]}>
          <AuthProvider>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/dashboard" element={<div>Dashboard Loaded</div>} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it("shows Zod validation errors when fields are missing or malformed", async () => {
    renderLogin();

    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText("Organisation ID is required")).toBeInTheDocument();
    expect(screen.getByText("Enter a valid email address")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();
  });

  it("submits credentials to /api/v1/auth/login and navigates to /dashboard on success", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          message: "Login successful",
          accessToken: "jwt-access-1",
          refreshToken: "rt-refresh-1",
          tokenType: "Bearer",
          expiresIn: 900,
          refreshExpiresIn: 604800,
          user: {
            id: "u-1",
            name: "Admin User",
            email: "admin@example.com",
            role: "ADMIN",
            organisationId: "org-1",
          },
        }),
        { status: 200 }
      )
    );

    renderLogin();

    fireEvent.change(screen.getByLabelText("Organisation ID"), {
      target: { value: "org-1" },
    });
    fireEvent.change(screen.getByLabelText("Work Email"), {
      target: { value: "admin@example.com" },
    });
    fireEvent.change(screen.getByLabelText("Password"), {
      target: { value: "StrongPassword123!" },
    });

    fireEvent.click(screen.getByRole("button", { name: /sign in/i }));

    await waitFor(() => {
      expect(screen.getByText("Dashboard Loaded")).toBeInTheDocument();
    });
  });
});
