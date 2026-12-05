import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext";
import { setStoredSession } from "../lib/auth-storage";
import { TechniciansPage } from "./TechniciansPage";
import { AdminAuditLogsPage } from "./AdminAuditLogsPage";
import { AdminQueuesPage } from "./AdminQueuesPage";

describe("TechniciansPage, AdminAuditLogsPage, and AdminQueuesPage", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  function wrap(ui: React.ReactNode) {
    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AuthProvider>{ui}</AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it("loads technician own profile automatically when signed in as TECHNICIAN", async () => {
    setStoredSession({
      accessToken: "jwt-tech",
      refreshToken: "rt-tech",
      user: {
        id: "tech-1",
        name: "Alex Tech",
        email: "tech@example.com",
        role: "TECHNICIAN",
        organisationId: "org-1",
      },
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith("/api/v1/skills")) {
        return new Response(
          JSON.stringify({
            count: 1,
            skills: [
              { id: "sk-1", organisationId: "org-1", name: "HVAC", createdAt: "" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/technicians/tech-1")) {
        return new Response(
          JSON.stringify({
            technician: {
              id: "tp-1",
              organisationId: "org-1",
              userId: "tech-1",
              availability: true,
              user: {
                id: "tech-1",
                name: "Alex Tech",
                email: "tech@example.com",
                role: "TECHNICIAN",
              },
              skills: [{ id: "ts-1", skillId: "sk-1", skill: { id: "sk-1", name: "HVAC" } }],
              propertyCoverages: [],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    wrap(<TechniciansPage />);

    expect(await screen.findByText("Alex Tech")).toBeInTheDocument();
    expect(screen.getAllByText("HVAC").length).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText(/cannot be assigned tickets until coverage is added/i)
    ).toBeInTheDocument();
  });

  it("renders audit logs and triggers failed-job replay for ADMIN", async () => {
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

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/admin/audit-logs")) {
        return new Response(
          JSON.stringify({
            message: "OK",
            count: 1,
            auditLogs: [
              {
                id: "aud-1",
                organisationId: "org-1",
                actorId: "admin-1",
                actorRole: "ADMIN",
                action: "TICKET_MERGED",
                entityType: "Ticket",
                entityId: "t-target",
                requestId: "req-42",
                metadata: { duplicateTicketId: "t-dup" },
                createdAt: "2026-12-05T00:00:00.000Z",
              },
            ],
            nextCursor: null,
            pagination: { limit: 25, hasMore: false, nextCursor: null },
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/v1/admin/queues/failed")) {
        return new Response(
          JSON.stringify({
            message: "OK",
            queueName: "attachments",
            count: 1,
            totalMatching: 1,
            jobs: [
              {
                id: "job-7",
                queueName: "attachments",
                name: "thumbnail",
                state: "failed",
                attemptsMade: 4,
                failedReason: "Object missing",
                timestamp: 1700000000000,
                finishedOn: 1700000005000,
                data: { attachmentId: "att-7", organisationId: "org-1" },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (
        url.endsWith("/api/v1/admin/queues/attachments/jobs/job-7/replay") &&
        init?.method === "POST"
      ) {
        return new Response(
          JSON.stringify({ message: "Replayed", jobId: "job-7" }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    wrap(
      <>
        <AdminAuditLogsPage />
        <AdminQueuesPage />
      </>
    );

    expect(await screen.findByText("TICKET_MERGED")).toBeInTheDocument();
    expect(await screen.findByText("job-7")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /replay/i }));
    await waitFor(() => {
      expect(screen.getByText("Replayed job job-7 successfully.")).toBeInTheDocument();
    });
  });
});
