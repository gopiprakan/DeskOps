import path from "node:path";
import { expect, Page, test } from "@playwright/test";
import {
  cleanupE2EOrgFixture,
  createE2EOrgFixture,
  disconnectE2EPrisma,
} from "./e2e-fixture.mjs";

const SCREENSHOT_DIR =
  process.env.E2E_SCREENSHOT_DIR || "./test-results/screenshots";

async function signInViaUi(
  page: Page,
  creds: { organisationId: string; email: string; password: string }
) {
  await page.goto("/login");
  await page.getByLabel("Organisation ID").fill(creds.organisationId);
  await page.getByLabel("Work Email").fill(creds.email);
  await page.getByLabel("Password").fill(creds.password);
  await page.getByRole("button", { name: /sign in/i }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(
    page.getByRole("heading", { name: "Operations Overview" })
  ).toBeVisible();
}

const PNG_1X1_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

async function selectSearchableOption(
  page: Page,
  triggerSelector: string,
  optionText: string
) {
  await page.locator(triggerSelector).click();
  await page
    .getByRole("option")
    .filter({ hasText: optionText })
    .first()
    .locator("button")
    .click();
}

test.describe("DeskOps Phase 1 End-to-End Journeys", () => {
  test.setTimeout(120_000);
  let fixture: Awaited<ReturnType<typeof createE2EOrgFixture>>;
  let foreignFixture: Awaited<ReturnType<typeof createE2EOrgFixture>>;

  test.beforeAll(async () => {
    fixture = await createE2EOrgFixture();
    foreignFixture = await createE2EOrgFixture();
  });

  test.afterAll(async () => {
    await cleanupE2EOrgFixture(fixture?.organisationId);
    await cleanupE2EOrgFixture(foreignFixture?.organisationId);
    await disconnectE2EPrisma();
  });

  test("complete multi-role ticket lifecycle, RBAC navigation, comments/watchers, Socket.io realtime, CR-1 merge, skills, and admin audit console", async ({
    browser,
  }) => {
    const residentCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const managerCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const techCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const adminCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });

    const residentPage = await residentCtx.newPage();
    const managerPage = await managerCtx.newPage();
    const techPage = await techCtx.newPage();
    const adminPage = await adminCtx.newPage();

    try {
      // 1. Unauthenticated access redirects to /login
      await residentPage.goto("/dashboard");
      await expect(residentPage).toHaveURL(/\/login$/);
      await residentPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "e2e-login.png"),
      });

      // 2. Resident signs in and sees RBAC-scoped navigation
      await signInViaUi(residentPage, {
        organisationId: fixture.organisationId,
        email: fixture.resident.email,
        password: fixture.password,
      });

      const resNav = residentPage.getByRole("navigation", {
        name: "Primary navigation",
      });
      await expect(resNav.getByRole("link", { name: "New Ticket" })).toBeVisible();
      await expect(
        resNav.getByRole("link", { name: "Skills & Coverage" })
      ).toHaveCount(0);
      await expect(resNav.getByRole("link", { name: "Audit Logs" })).toHaveCount(0);

      // Direct restricted navigation blocked cleanly
      await residentPage.goto("/admin/audit-logs");
      await expect(
        residentPage.getByRole("heading", { name: "Access Restricted" })
      ).toBeVisible();
      await residentPage.goto("/technicians");
      await expect(
        residentPage.getByRole("heading", { name: "Access Restricted" })
      ).toBeVisible();

      // 3. Resident creates a maintenance ticket via searchable Property -> Unit dropdowns
      await residentPage.goto("/tickets/new");
      await selectSearchableOption(residentPage, "#propertyId", fixture.propertyName);
      await selectSearchableOption(
        residentPage,
        "#unitId",
        `Unit ${fixture.unitNumber}`
      );
      await residentPage.getByLabel("Priority").selectOption("HIGH");
      await residentPage
        .getByLabel("Summary Title *")
        .fill("E2E Chiller Seal Leak");
      await residentPage
        .getByLabel("Detailed Description *")
        .fill("Frost buildup on Bay 01 intake valve.");
      await residentPage
        .getByLabel("Temperature-Controlled Environment / Asset")
        .check();
      await residentPage.getByLabel("Temperature Zone *").fill("Cold Bay 01");
      await residentPage
        .getByLabel("Initial Temperature Reading (°C) *")
        .fill("4.2");

      await residentPage.getByRole("button", { name: /create ticket/i }).click();
      await expect(residentPage).toHaveURL(/\/tickets\/(?!new$)[a-z0-9_-]+$/i);
      const ticketUrl = residentPage.url();
      const primaryTicketId = ticketUrl.split("/").pop()!;

      await expect(
        residentPage.getByRole("heading", { name: "E2E Chiller Seal Leak" })
      ).toBeVisible();

      // Resident subscribes as watcher and adds public comment (INTERNAL radio is hidden)
      await residentPage.getByRole("button", { name: /watch ticket/i }).click();
      await expect(
        residentPage.getByRole("button", { name: /unwatch/i })
      ).toBeVisible();
      await expect(
        residentPage.getByText(/INTERNAL \(staff only\)/i)
      ).toHaveCount(0);

      await residentPage
        .getByLabel("Add Comment")
        .fill("Resident initial public note");
      await residentPage.getByRole("button", { name: /post comment/i }).click();
      await expect(
        residentPage.getByText("Resident initial public note")
      ).toBeVisible();

      // Capture live dashboard screenshot as Manager
      await signInViaUi(managerPage, {
        organisationId: fixture.organisationId,
        email: fixture.manager.email,
        password: fixture.password,
      });
      await expect(managerPage.getByText("E2E Chiller Seal Leak")).toBeVisible();
      await managerPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "e2e-dashboard.png"),
      });

      // Manager navigates to tickets list screenshot & opens ticket
      await managerPage.goto("/tickets");
      await expect(managerPage.getByText("E2E Chiller Seal Leak")).toBeVisible();
      await managerPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "e2e-tickets-list.png"),
      });

      await managerPage.goto(`/tickets/${primaryTicketId}`);
      await expect(
        managerPage.getByText("Live updates active")
      ).toBeVisible();
      await expect(
        residentPage.getByText("Live updates active")
      ).toBeVisible();

      // 4. Manager triages and assigns Eligible Technician via searchable dropdown
      await managerPage.getByRole("button", { name: /move to triaged/i }).click();
      await expect(
        managerPage.getByRole("heading", { name: "Assign Eligible Technician" })
      ).toBeVisible();
      await selectSearchableOption(
        managerPage,
        "#assign-technician-select",
        fixture.technician.name
      );
      await managerPage.getByRole("button", { name: /^assign$/i }).click();
      await expect(managerPage.getByText("ASSIGNED").first()).toBeVisible();

      // Browser attachment upload -> READY thumbnail -> Download (when live S3/worker is active)
      if (process.env.E2E_LIVE_ATTACHMENTS === "true") {
        await residentPage.locator('input[type="file"]').setInputFiles({
          name: "e2e-seal-photo.png",
          mimeType: "image/png",
          buffer: PNG_1X1_BYTES,
        });
        await expect(
          residentPage.getByText("e2e-seal-photo.png")
        ).toBeVisible({ timeout: 20_000 });
        await expect(
          residentPage.locator('img[alt="Thumbnail for e2e-seal-photo.png"]')
        ).toBeVisible({ timeout: 30_000 });
        const downloadHref = await residentPage
          .getByRole("link", { name: /download/i })
          .first()
          .getAttribute("href");
        expect(downloadHref).toBeTruthy();
        const dlResponse = await residentPage.request.get(downloadHref!);
        expect(dlResponse.status()).toBe(200);
        expect(Buffer.from(await dlResponse.body())).toEqual(PNG_1X1_BYTES);
      }

      // Cross-tenant isolation check: Foreign Org B Admin sees 0 Org A tickets & gets 404 on direct URL
      const foreignCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const foreignPage = await foreignCtx.newPage();
      try {
        await signInViaUi(foreignPage, {
          organisationId: foreignFixture.organisationId,
          email: foreignFixture.admin.email,
          password: foreignFixture.password,
        });
        await foreignPage.goto("/tickets");
        await expect(foreignPage.getByText("E2E Chiller Seal Leak")).toHaveCount(0);

        await foreignPage.goto(`/tickets/${primaryTicketId}`);
        await expect(
          foreignPage.getByText(/Ticket not found/i)
        ).toBeVisible();
        await expect(
          foreignPage.getByRole("heading", { name: "E2E Chiller Seal Leak" })
        ).toHaveCount(0);
      } finally {
        await foreignCtx.close();
      }

      // Manager role restriction check: Manager cannot access Admin-only audit logs
      await managerPage.goto("/admin/audit-logs");
      await expect(
        managerPage.getByRole("heading", { name: "Access Restricted" })
      ).toBeVisible();
      await managerPage.goto(`/tickets/${primaryTicketId}`);

      // Real-time visibility test: Manager posts INTERNAL and PUBLIC comments
      await managerPage
        .getByLabel("Add Comment")
        .fill("Confidential internal dispatch note");
      await managerPage.getByLabel(/INTERNAL \(staff only\)/i).check();
      await managerPage.getByRole("button", { name: /post comment/i }).click();
      await expect(
        managerPage.getByText("Confidential internal dispatch note")
      ).toBeVisible();
      await expect(managerPage.getByLabel("Add Comment")).toHaveValue("");

      await managerPage
        .getByLabel("Add Comment")
        .fill("Manager public ETA update");
      await managerPage.getByLabel(/PUBLIC \(visible to resident\)/i).check();
      await managerPage.getByRole("button", { name: /post comment/i }).click();
      await expect(
        managerPage.getByText("Manager public ETA update")
      ).toBeVisible();

      // Resident context receives PUBLIC comment via Socket.io without reload, and NEVER sees INTERNAL
      await expect(
        residentPage.getByText("Manager public ETA update")
      ).toBeVisible();
      await expect(
        residentPage.getByText("Confidential internal dispatch note")
      ).toHaveCount(0);

      // 5. Technician signs in, verifies own skills/coverage, completes work -> RESOLVED
      await signInViaUi(techPage, {
        organisationId: fixture.organisationId,
        email: fixture.technician.email,
        password: fixture.password,
      });
      const techNav = techPage.getByRole("navigation", {
        name: "Primary navigation",
      });
      await expect(techNav.getByRole("link", { name: "New Ticket" })).toHaveCount(0);

      // Technician role restriction: cannot open /tickets/new or /admin/queues
      await techPage.goto("/tickets/new");
      await expect(
        techPage.getByRole("heading", { name: "Access Restricted" })
      ).toBeVisible();
      await techPage.goto("/admin/queues");
      await expect(
        techPage.getByRole("heading", { name: "Access Restricted" })
      ).toBeVisible();

      await techPage.goto("/technicians");
      await expect(
        techPage.locator("#main-content").getByText(fixture.technician.name)
      ).toBeVisible();
      await expect(
        techPage.locator("#main-content").getByText("Refrigeration").first()
      ).toBeVisible();
      await techPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "e2e-technicians.png"),
      });

      await techPage.goto(`/tickets/${primaryTicketId}`);
      await techPage
        .getByRole("button", { name: /move to in progress/i })
        .click();
      await expect(
        techPage.getByRole("button", { name: /move to on hold/i })
      ).toBeVisible();
      await techPage.getByRole("button", { name: /move to on hold/i }).click();
      await expect(
        techPage.getByRole("button", { name: /move to in progress/i })
      ).toBeVisible();
      await techPage
        .getByRole("button", { name: /move to in progress/i })
        .click();
      await techPage.getByRole("button", { name: /move to resolved/i }).click();
      await expect(techPage.getByText("RESOLVED").first()).toBeVisible();

      // 6. Resident reopens RESOLVED -> IN_PROGRESS, then Manager closes after Tech resolves
      await residentPage.reload();
      await residentPage
        .getByRole("button", { name: /reopen ticket \(in progress\)/i })
        .click();
      await expect(residentPage.getByText("IN PROGRESS").first()).toBeVisible();

      await techPage.reload();
      await techPage.getByRole("button", { name: /move to resolved/i }).click();

      await managerPage.reload();
      await managerPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "e2e-ticket-detail.png"),
      });

      // 7. Create a duplicate ticket as Resident, then merge via CR-1 as Manager before closing
      await residentPage.goto("/tickets/new");
      await selectSearchableOption(residentPage, "#propertyId", fixture.propertyName);
      await selectSearchableOption(
        residentPage,
        "#unitId",
        `Unit ${fixture.unitNumber}`
      );
      await residentPage
        .getByLabel("Summary Title *")
        .fill("E2E Duplicate Chiller Report");
      await residentPage
        .getByLabel("Detailed Description *")
        .fill("Duplicate submission for Bay 01.");
      await residentPage.getByRole("button", { name: /create ticket/i }).click();
      await expect(residentPage).toHaveURL(/\/tickets\/(?!new$)[a-z0-9_-]+$/i);
      const duplicateTicketId = residentPage.url().split("/").pop()!;

      await managerPage.goto(`/tickets/${primaryTicketId}`);
      await managerPage
        .getByLabel("Duplicate Ticket ID")
        .fill(duplicateTicketId);
      await managerPage
        .getByRole("button", { name: /merge duplicate into this ticket/i })
        .click();
      await expect(
        managerPage.getByText(/Merged duplicate/i).first()
      ).toBeVisible();

      await managerPage.getByLabel("Add Comment").fill("Follow-up check in Cold Bay 01");
      await managerPage.getByLabel("Follow-up temperature check").check();
      await managerPage.getByLabel("Optional temperature reading").fill("-18.5");
      await managerPage.getByRole("button", { name: /post comment/i }).click();
      await expect(managerPage.getByText("Follow-up check in Cold Bay 01", { exact: true })).toBeVisible();

      await managerPage.getByRole("button", { name: /move to closed/i }).click();
      await expect(managerPage.getByText("CLOSED").first()).toBeVisible();

      // 8. Admin console: verify Audit Logs & Failed Jobs queue view + Sign out
      await signInViaUi(adminPage, {
        organisationId: fixture.organisationId,
        email: fixture.admin.email,
        password: fixture.password,
      });

      await adminPage.goto("/admin/audit-logs");
      await expect(adminPage.getByText("TICKET_MERGED").first()).toBeVisible();
      await adminPage.screenshot({
        path: path.join(SCREENSHOT_DIR, "e2e-admin-audit.png"),
      });

      await adminPage.goto("/admin/queues");
      await expect(
        adminPage.getByRole("heading", { name: "Failed Background Jobs" })
      ).toBeVisible();

      // Sign out verifies clean logout & redirect
      await adminPage.getByRole("button", { name: /sign out/i }).click();
      await expect(adminPage).toHaveURL(/\/login$/);
    } finally {
      await residentCtx.close();
      await managerCtx.close();
      await techCtx.close();
      await adminCtx.close();
    }
  });
});
