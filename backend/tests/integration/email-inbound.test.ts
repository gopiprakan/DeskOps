import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import {
  CommentVisibility,
  InboundEmailAction,
  TicketPriority,
  TicketStatus,
  UserRole,
} from "@prisma/client";
import bcrypt from "bcryptjs";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import { generateEmailReplyToken } from "../../src/services/email-inbound.service";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

const WEBHOOK_SECRET = "integration-email-webhook-secret";
const REPLY_SECRET = "integration-email-reply-secret";

function signWebhookPayload(payload: unknown): string {
  const raw = JSON.stringify(payload);
  return crypto.createHmac("sha256", WEBHOOK_SECRET).update(raw).digest("hex");
}

describe("FR-1.05 Email-to-Ticket PostgreSQL Integration", () => {
  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let adminAToken: string;
  let managerAToken: string;
  let tech1AToken: string;
  let resident1AToken: string;

  beforeAll(() => {
    assertIntegrationEnv();
  });

  beforeEach(async () => {
    process.env.EMAIL_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.EMAIL_REPLY_TOKEN_SECRET = REPLY_SECRET;

    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");

    [adminAToken, managerAToken, tech1AToken, resident1AToken] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.admin),
      loginAndGetToken(app, orgA.organisationId, orgA.manager),
      loginAndGetToken(app, orgA.organisationId, orgA.technician1),
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
    ]);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("creates a ticket from a signed inbound email using Resident email resolution and threads authorized replies", async () => {
    // Link a User matching residentRecord.email so email ticket creation resolves unit automatically
    const residentProfileUser = await prisma.user.create({
      data: {
        organisationId: orgA.organisationId,
        name: "Resident With Profile",
        email: "orga-profile@example.com",
        passwordHash: await bcrypt.hash("TestPassword123!", 4),
        role: UserRole.RESIDENT,
      },
    });

    const createPayload = {
      organisationId: orgA.organisationId,
      messageId: "<email-create-1@example.com>",
      senderEmail: residentProfileUser.email,
      subject: "HVAC noise in unit",
      body: "Loud rattling sound from ceiling vent.",
      priority: TicketPriority.HIGH,
      requiredSkillId: orgA.skillId,
    };

    const createRes = await request(app)
      .post("/api/v1/email/inbound")
      .set("x-email-signature", `sha256=${signWebhookPayload(createPayload)}`)
      .send(createPayload);

    expect(createRes.status).toBe(201);
    expect(createRes.body.status).toBe("processed");
    expect(createRes.body.action).toBe(InboundEmailAction.TICKET_CREATED);

    const createdTicketId = createRes.body.ticketId as string;
    const replyToken = createRes.body.replyToken as string;
    expect(replyToken).toBe(
      generateEmailReplyToken(orgA.organisationId, createdTicketId)
    );

    const ticket = await prisma.ticket.findUnique({
      where: { id: createdTicketId },
    });
    expect(ticket).not.toBeNull();
    expect(ticket?.organisationId).toBe(orgA.organisationId);
    expect(ticket?.unitId).toBe(orgA.unitId);
    expect(ticket?.residentId).toBe(orgA.residentRecordId);
    expect(ticket?.requiredSkillId).toBe(orgA.skillId);
    expect(ticket?.createdById).toBe(residentProfileUser.id);

    // Assign technician1 so tech1 is allowed to reply via email
    await prisma.ticket.update({
      where: { id: createdTicketId },
      data: { assignedToId: orgA.technician1.id, status: TicketStatus.ASSIGNED },
    });

    // Creator resident replies using the reply token
    const residentReplyPayload = {
      organisationId: orgA.organisationId,
      messageId: "<email-reply-res-1@example.com>",
      senderEmail: residentProfileUser.email,
      subject: `Re: HVAC noise in unit [Ref: ${replyToken}]`,
      body: "Noise is louder after midnight.",
    };

    const residentReplyRes = await request(app)
      .post("/api/v1/email/inbound")
      .set("x-email-signature", signWebhookPayload(residentReplyPayload))
      .send(residentReplyPayload);

    expect(residentReplyRes.status).toBe(201);
    expect(residentReplyRes.body.action).toBe(InboundEmailAction.COMMENT_ADDED);
    expect(residentReplyRes.body.ticketId).toBe(createdTicketId);

    // Assigned technician replies with an INTERNAL note via email
    const techReplyPayload = {
      organisationId: orgA.organisationId,
      messageId: "<email-reply-tech-1@example.com>",
      senderEmail: orgA.technician1.email,
      subject: `Re: HVAC noise [${replyToken}]`,
      body: "Checked damper motor; replacement ordered.",
      visibility: CommentVisibility.INTERNAL,
    };

    const techReplyRes = await request(app)
      .post("/api/v1/email/inbound")
      .set("x-email-signature", signWebhookPayload(techReplyPayload))
      .send(techReplyPayload);

    expect(techReplyRes.status).toBe(201);
    expect(techReplyRes.body.action).toBe(InboundEmailAction.COMMENT_ADDED);

    const comments = await prisma.ticketComment.findMany({
      where: { organisationId: orgA.organisationId, ticketId: createdTicketId },
      orderBy: { createdAt: "asc" },
    });
    expect(comments).toHaveLength(2);
    expect(comments[0]?.visibility).toBe(CommentVisibility.PUBLIC);
    expect(comments[1]?.visibility).toBe(CommentVisibility.INTERNAL);
  });

  it("enforces tenant isolation, sender authorization, reply token integrity, and merged-ticket rejection", async () => {
    const ticketA = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      assignedToId: orgA.technician1.id,
      status: TicketStatus.ASSIGNED,
    });

    const dupTicketA = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      status: TicketStatus.NEW,
      title: "Duplicate Ticket A",
    });

    const tokenA = generateEmailReplyToken(orgA.organisationId, ticketA.id);

    // Cross-tenant reply token rejected when posted against Org B
    const crossTenantRes = await request(app)
      .post("/api/v1/email/inbound")
      .set(
        "x-email-signature",
        signWebhookPayload({
          organisationId: orgB.organisationId,
          messageId: "<cross-org-reply@example.com>",
          senderEmail: orgB.admin.email,
          subject: `Re: Test [Ref: ${tokenA}]`,
          body: "Cross-tenant probe",
        })
      )
      .send({
        organisationId: orgB.organisationId,
        messageId: "<cross-org-reply@example.com>",
        senderEmail: orgB.admin.email,
        subject: `Re: Test [Ref: ${tokenA}]`,
        body: "Cross-tenant probe",
      });
    expect(crossTenantRes.status).toBe(403);

    // Org B user cannot email Org A
    const crossSenderPayload = {
      organisationId: orgA.organisationId,
      messageId: "<cross-sender@example.com>",
      senderEmail: orgB.resident1.email,
      subject: `Re: Test [Ref: ${tokenA}]`,
      body: "Wrong org user",
    };
    const crossSenderRes = await request(app)
      .post("/api/v1/email/inbound")
      .set("x-email-signature", signWebhookPayload(crossSenderPayload))
      .send(crossSenderPayload);
    expect(crossSenderRes.status).toBe(403);

    // Unrelated resident2 and unassigned technician2 cannot reply to ticketA
    for (const unauthorisedEmail of [orgA.resident2.email, orgA.technician2.email]) {
      const payload = {
        organisationId: orgA.organisationId,
        messageId: `<unauth-${unauthorisedEmail}@example.com>`,
        senderEmail: unauthorisedEmail,
        subject: `Re: Test [Ref: ${tokenA}]`,
        body: "Unauthorised reply",
      };
      const res = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookPayload(payload))
        .send(payload);
      expect(res.status).toBe(403);
    }

    // Merge duplicate into ticketA, then confirm email reply to duplicate fails with 409
    const mergeRes = await request(app)
      .post(`/api/v1/tickets/${ticketA.id}/merge`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ duplicateTicketId: dupTicketA.id });
    expect(mergeRes.status).toBe(200);

    const dupToken = generateEmailReplyToken(orgA.organisationId, dupTicketA.id);
    const mergedReplyPayload = {
      organisationId: orgA.organisationId,
      messageId: "<reply-to-merged@example.com>",
      senderEmail: orgA.resident1.email,
      subject: `Re: Merged [${dupToken}]`,
      body: "Replying to merged duplicate",
    };
    const mergedReplyRes = await request(app)
      .post("/api/v1/email/inbound")
      .set("x-email-signature", signWebhookPayload(mergedReplyPayload))
      .send(mergedReplyPayload);
    expect(mergedReplyRes.status).toBe(409);
  });

  it("prevents duplicate ticket creation sequentially and under 10 concurrent webhook deliveries", async () => {
    const sharedPayload = {
      organisationId: orgA.organisationId,
      messageId: "<concurrent-email-1@example.com>",
      senderEmail: orgA.resident1.email,
      subject: "Lobby door lock jammed",
      body: "Keycard reader beeps red.",
      unitId: orgA.unitId,
    };
    const sig = signWebhookPayload(sharedPayload);

    const concurrentResponses = await Promise.all(
      Array.from({ length: 10 }, () =>
        request(app)
          .post("/api/v1/email/inbound")
          .set("x-email-signature", sig)
          .send(sharedPayload)
      )
    );

    const statuses = concurrentResponses.map((r) => r.status);
    expect(statuses.every((s) => s === 201 || s === 200)).toBe(true);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 200)).toHaveLength(9);

    const ticketIds = new Set(concurrentResponses.map((r) => r.body.ticketId));
    expect(ticketIds.size).toBe(1);

    const tickets = await prisma.ticket.findMany({
      where: { organisationId: orgA.organisationId },
    });
    expect(tickets).toHaveLength(1);

    const inboundRecords = await prisma.inboundEmailMessage.findMany({
      where: { organisationId: orgA.organisationId },
    });
    expect(inboundRecords).toHaveLength(1);

    // Same providerMessageId in Org B is isolated and succeeds cleanly
    const orgBPayload = {
      organisationId: orgB.organisationId,
      messageId: "<concurrent-email-1@example.com>",
      senderEmail: orgB.resident1.email,
      subject: "OrgB same messageId",
      body: "Separate org email",
      unitId: orgB.unitId,
    };
    const orgBRes = await request(app)
      .post("/api/v1/email/inbound")
      .set("x-email-signature", signWebhookPayload(orgBPayload))
      .send(orgBPayload);
    expect(orgBRes.status).toBe(201);
    expect(orgBRes.body.ticketId).not.toBe(tickets[0]?.id);
  });

  it("supports authenticated ADMIN/MANAGER mock email testing and blocks unauthorized roles", async () => {
    const mockPayload = {
      messageId: "<mock-test-1@example.com>",
      senderEmail: orgA.resident1.email,
      subject: "Mocked lobby spill",
      body: "Needs mop near elevator.",
      unitId: orgA.unitId,
    };

    const resDenied = await request(app)
      .post("/api/v1/email/mock")
      .set("Authorization", `Bearer ${resident1AToken}`)
      .send(mockPayload);
    expect(resDenied.status).toBe(403);

    const techDenied = await request(app)
      .post("/api/v1/email/mock")
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send(mockPayload);
    expect(techDenied.status).toBe(403);

    const crossOrgDenied = await request(app)
      .post("/api/v1/email/mock")
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ ...mockPayload, organisationId: orgB.organisationId });
    expect(crossOrgDenied.status).toBe(404);

    const managerCreateRes = await request(app)
      .post("/api/v1/email/mock")
      .set("Authorization", `Bearer ${managerAToken}`)
      .send(mockPayload);
    expect(managerCreateRes.status).toBe(201);
    expect(managerCreateRes.body.action).toBe(InboundEmailAction.TICKET_CREATED);

    const managerDupRes = await request(app)
      .post("/api/v1/email/mock")
      .set("Authorization", `Bearer ${adminAToken}`)
      .send(mockPayload);
    expect(managerDupRes.status).toBe(200);
    expect(managerDupRes.body.status).toBe("duplicate_ignored");
  });
});
