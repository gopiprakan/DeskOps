import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext";
import { setStoredSession } from "../lib/auth-storage";
import { TicketsListPage } from "./TicketsListPage";
import { CreateTicketPage } from "./CreateTicketPage";
import { CommentsSection } from "../components/CommentsSection";

describe("Ticket Lifecycle, Pagination, Create & Comments UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  function renderWithProviders(ui: React.ReactNode, initialPath = "/tickets") {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[initialPath]}>
          <AuthProvider>
            <Routes>
              <Route path="*" element={ui} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it("renders cursor pagination controls and filters on TicketsListPage", async () => {
    setStoredSession({
      accessToken: "jwt-1",
      refreshToken: "rt-1",
      user: {
        id: "mgr-1",
        name: "Manager",
        email: "mgr@example.com",
        role: "MANAGER",
        organisationId: "org-1",
      },
    });

    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "Tickets retrieved successfully",
          count: 1,
          tickets: [
            {
              id: "t-1",
              organisationId: "org-1",
              propertyId: "p-1",
              unitId: "u-1",
              residentId: null,
              requiredSkillId: null,
              createdById: "res-1",
              assignedToId: null,
              title: "Broken Cooling Coil",
              description: "Needs repair",
              priority: "HIGH",
              status: "NEW",
              isTemperatureControlled: true,
              temperatureZone: "Cold Bay",
              temperatureReading: 8.5,
              mergedIntoTicketId: null,
              mergedAt: null,
              mergedById: null,
              resolvedAt: null,
              closedAt: null,
              createdAt: "2026-12-05T00:00:00.000Z",
              updatedAt: "2026-12-05T00:00:00.000Z",
              property: { id: "p-1", name: "North Depot" },
              unit: { id: "u-1", unitNumber: "101" },
              resident: null,
              assignedTo: null,
              requiredSkill: null,
            },
          ],
          nextCursor: "cursor-page-2",
          pagination: { limit: 25, hasMore: true, nextCursor: "cursor-page-2" },
        }),
        { status: 200 }
      )
    );

    renderWithProviders(<TicketsListPage />);

    expect(await screen.findByText("Broken Cooling Coil")).toBeInTheDocument();
    const nextButton = screen.getByRole("button", { name: /next/i });
    expect(nextButton).toBeEnabled();

    fireEvent.click(nextButton);
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining("cursor=cursor-page-2"),
        expect.anything()
      );
    });
  });

  it("validates temperature-controlled fields on CreateTicketPage", async () => {
    setStoredSession({
      accessToken: "jwt-1",
      refreshToken: "rt-1",
      user: {
        id: "res-1",
        name: "Resident",
        email: "res@example.com",
        role: "RESIDENT",
        organisationId: "org-1",
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          message: "OK",
          count: 0,
          tickets: [],
          nextCursor: null,
          pagination: { limit: 25, hasMore: false, nextCursor: null },
        }),
        { status: 200 }
      )
    );

    renderWithProviders(<CreateTicketPage />, "/tickets/new");

    fireEvent.click(
      screen.getByLabelText("Temperature-Controlled Environment / Asset")
    );
    fireEvent.click(screen.getByRole("button", { name: /create ticket/i }));

    expect(
      await screen.findByText(
        "Temperature zone is required when temperature control is enabled"
      )
    ).toBeInTheDocument();
  });

  it("hides INTERNAL comment option from RESIDENT users", async () => {
    setStoredSession({
      accessToken: "jwt-1",
      refreshToken: "rt-1",
      user: {
        id: "res-1",
        name: "Resident",
        email: "res@example.com",
        role: "RESIDENT",
        organisationId: "org-1",
      },
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({ message: "OK", count: 0, comments: [] }),
        { status: 200 }
      )
    );

    renderWithProviders(<CommentsSection ticketId="t-1" />);

    expect(await screen.findByText("Comments (0)")).toBeInTheDocument();
    expect(screen.queryByText(/INTERNAL \(staff only\)/i)).not.toBeInTheDocument();
  });
});
