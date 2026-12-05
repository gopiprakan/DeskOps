import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext";
import { setStoredSession } from "../lib/auth-storage";
import { AttachmentsSection } from "./AttachmentsSection";
import { MergeTicketSection } from "./MergeTicketSection";

describe("AttachmentsSection and MergeTicketSection", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    setStoredSession({
      accessToken: "jwt-1",
      refreshToken: "rt-1",
      user: {
        id: "admin-1",
        name: "Admin",
        email: "admin@example.com",
        role: "ADMIN",
        organisationId: "org-1",
      },
    });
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

  it("rejects unsupported file types before requesting presigned upload URLs", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ attachments: [] }), { status: 200 })
    );

    const { container } = wrap(<AttachmentsSection ticketId="t-1" />);
    expect(await screen.findByText("Attachments (0)")).toBeInTheDocument();

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });

    expect(
      await screen.findByText("Only JPEG, PNG, and PDF files are supported.")
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("executes CR-1 duplicate merge and renders transfer counts", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes("/api/v1/tickets?")) {
        return new Response(
          JSON.stringify({
            message: "OK",
            count: 1,
            tickets: [
              {
                id: "dup-99",
                title: "Duplicate leak report",
                status: "NEW",
                mergedIntoTicketId: null,
              },
            ],
            nextCursor: null,
            pagination: { limit: 50, hasMore: false, nextCursor: null },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith("/api/v1/tickets/t-target/merge") && init?.method === "POST") {
        return new Response(
          JSON.stringify({
            message: "Tickets merged successfully",
            targetTicketId: "t-target",
            duplicateTicketId: "dup-99",
            commentsTransferred: 3,
            watchersTransferred: 1,
            watchersDeduplicated: 1,
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({}), { status: 404 });
    });

    wrap(<MergeTicketSection targetTicketId="t-target" />);

    const select = await screen.findByLabelText("Select Open Ticket in Organisation");
    fireEvent.change(select, { target: { value: "dup-99" } });

    fireEvent.click(
      screen.getByRole("button", { name: /merge duplicate into this ticket/i })
    );

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("3 comment(s) transferred");
    });
  });
});
