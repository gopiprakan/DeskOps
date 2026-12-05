import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext";
import { RealtimeProvider } from "../context/RealtimeContext";
import { setStoredSession } from "../lib/auth-storage";
import { DashboardPage } from "./DashboardPage";
import { CreateTicketPage } from "./CreateTicketPage";
import { TicketDetailPage } from "./TicketDetailPage";

describe("Usability Hardening: Metrics Aggregation & Searchable Dropdowns", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  function renderApp(ui: React.ReactNode, initialPath = "/") {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={[initialPath]}>
          <AuthProvider>
            <RealtimeProvider>
              <Routes>
                <Route path="*" element={ui} />
              </Routes>
            </RealtimeProvider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it("displays database-aggregated metrics beyond 100 tickets on DashboardPage", async () => {
    setStoredSession({
      accessToken: "jwt-admin",
      refreshToken: "rt-admin",
      user: {
        id: "admin-1",
        name: "Org Admin",
        email: "admin@example.com",
        role: "ADMIN",
        organisationId: "org-1",
      },
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/tickets/metrics")) {
        return new Response(
          JSON.stringify({
            message: "Ticket metrics retrieved successfully",
            metrics: {
              total: 142,
              open: 118,
              resolved: 18,
              closed: 6,
              highUrgentOpen: 14,
              tempControlledOpen: 6,
              byStatus: {
                NEW: 50,
                TRIAGED: 25,
                ASSIGNED: 18,
                IN_PROGRESS: 20,
                ON_HOLD: 5,
                RESOLVED: 18,
                CLOSED: 6,
              },
            },
          }),
          { status: 200 }
        );
      }

      if (url.includes("/api/v1/tickets?limit=8")) {
        return new Response(
          JSON.stringify({
            message: "Tickets retrieved successfully",
            count: 0,
            tickets: [],
            nextCursor: null,
            pagination: { limit: 8, hasMore: false, nextCursor: null },
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({}), { status: 404 });
    });

    renderApp(<DashboardPage />, "/dashboard");

    expect(await screen.findByText("118")).toBeInTheDocument();
    expect(
      screen.getByText("Aggregated across all 142 accessible tickets")
    ).toBeInTheDocument();
  });

  it("cascades searchable Property selection into filtered Units on CreateTicketPage", async () => {
    setStoredSession({
      accessToken: "jwt-res",
      refreshToken: "rt-res",
      user: {
        id: "res-1",
        name: "Resident",
        email: "res@example.com",
        role: "RESIDENT",
        organisationId: "org-1",
      },
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/properties")) {
        return new Response(
          JSON.stringify({
            count: 1,
            properties: [{ id: "prop-9", name: "Oak Tower", address: "90 Oak St" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/units?propertyId=prop-9")) {
        return new Response(
          JSON.stringify({
            count: 1,
            units: [
              {
                id: "unit-9a",
                propertyId: "prop-9",
                unitNumber: "901A",
                property: { id: "prop-9", name: "Oak Tower" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    renderApp(<CreateTicketPage />, "/tickets/new");

    const propertyTrigger = await screen.findByRole("button", { name: /property/i });
    fireEvent.click(propertyTrigger);
    const propOption = await screen.findByRole("option", { name: /oak tower/i });
    fireEvent.click(propOption.querySelector("button")!);

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        expect.stringContaining("/api/v1/units?propertyId=prop-9"),
        expect.anything()
      );
    });

    const unitTrigger = screen.getByRole("button", { name: /unit/i });
    fireEvent.click(unitTrigger);
    expect(await screen.findByText("Unit 901A")).toBeInTheDocument();
  });

  it("loads eligible technicians for assignment on TicketDetailPage", async () => {
    setStoredSession({
      accessToken: "jwt-mgr",
      refreshToken: "rt-mgr",
      user: {
        id: "mgr-1",
        name: "Manager",
        email: "mgr@example.com",
        role: "MANAGER",
        organisationId: "org-1",
      },
    });

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/tickets/ticket-77")) {
        return new Response(
          JSON.stringify({
            message: "Ticket retrieved",
            ticket: {
              id: "ticket-77",
              organisationId: "org-1",
              propertyId: "prop-1",
              unitId: "unit-1",
              residentId: null,
              requiredSkillId: "sk-hvac",
              createdById: "res-1",
              assignedToId: null,
              title: "Chiller fault",
              description: "Alert active",
              priority: "HIGH",
              status: "TRIAGED",
              isTemperatureControlled: false,
              temperatureZone: null,
              temperatureReading: null,
              mergedIntoTicketId: null,
              mergedAt: null,
              mergedById: null,
              resolvedAt: null,
              closedAt: null,
              createdAt: "2026-12-05T00:00:00.000Z",
              updatedAt: "2026-12-05T00:00:00.000Z",
              property: { id: "prop-1", name: "Cold Hub", address: "1 Ice Way" },
              unit: { id: "unit-1", unitNumber: "B1" },
              resident: null,
              createdBy: { id: "res-1", name: "Resident", role: "RESIDENT" },
              assignedTo: null,
              requiredSkill: { id: "sk-hvac", name: "HVAC" },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/technicians?eligibleForTicketId=ticket-77")) {
        return new Response(
          JSON.stringify({
            count: 1,
            technicians: [
              {
                id: "prof-1",
                userId: "tech-eligible-1",
                availability: true,
                eligible: true,
                user: {
                  id: "tech-eligible-1",
                  name: "Jordan HVAC",
                  email: "jordan@example.com",
                  role: "TECHNICIAN",
                },
                skills: [{ id: "ts-1", skillId: "sk-hvac", skill: { id: "sk-hvac", name: "HVAC" } }],
                propertyCoverages: [],
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/tickets/ticket-77/history")) {
        return new Response(JSON.stringify({ count: 0, events: [] }), { status: 200 });
      }
      if (url.includes("/comments")) {
        return new Response(JSON.stringify({ count: 0, comments: [] }), { status: 200 });
      }
      if (url.includes("/attachments") || url.includes("/watchers")) {
        return new Response(JSON.stringify({ count: 0, attachments: [], watchers: [] }), {
          status: 200,
        });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/tickets/ticket-77"]}>
          <AuthProvider>
            <RealtimeProvider>
              <Routes>
                <Route path="/tickets/:id" element={<TicketDetailPage />} />
              </Routes>
            </RealtimeProvider>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );

    const techTrigger = await screen.findByRole("button", { name: /eligible technician/i });
    fireEvent.click(techTrigger);
    expect(await screen.findByText("Jordan HVAC")).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/technicians?eligibleForTicketId=ticket-77"),
      expect.anything()
    );
  });
});
