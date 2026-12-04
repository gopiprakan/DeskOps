import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import * as jwt from "jsonwebtoken";
import {
  CommentVisibility,
  InboundEmailAction,
  Prisma,
  TicketPriority,
  TicketStatus,
  UserRole,
} from "@prisma/client";

const mocks = vi.hoisted(() => ({
  inboundFindUnique: vi.fn(),
  inboundCreate: vi.fn(),
  userFindUnique: vi.fn(),
  ticketFindFirst: vi.fn(),
  ticketCreate: vi.fn(),
  ticketEventCreate: vi.fn(),
  ticketCommentCreate: vi.fn(),
  unitFindFirst: vi.fn(),
  residentFindFirst: vi.fn(),
  skillFindFirst: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    inboundEmailMessage: {
      findUnique: mocks.inboundFindUnique,
      create: mocks.inboundCreate,
    },
    user: {
      findUnique: mocks.userFindUnique,
    },
    ticket: {
      findFirst: mocks.ticketFindFirst,
      create: mocks.ticketCreate,
    },
    ticketEvent: {
      create: mocks.ticketEventCreate,
    },
    ticketComment: {
      create: mocks.ticketCommentCreate,
    },
    unit: {
      findFirst: mocks.unitFindFirst,
    },
    resident: {
      findFirst: mocks.residentFindFirst,
    },
    skill: {
      findFirst: mocks.skillFindFirst,
    },
    $transaction: mocks.transaction,
  },
}));

import app from "../app";
import { generateEmailReplyToken } from "../services/email-inbound.service";

const JWT_SECRET = "email-unit-jwt-secret";
const WEBHOOK_SECRET = "email-unit-webhook-secret";
const REPLY_SECRET = "email-unit-reply-secret";

function signWebhookBody(payload: unknown, secret = WEBHOOK_SECRET): string {
  const raw = JSON.stringify(payload);
  return crypto.createHmac("sha256", secret).update(raw).digest("hex");
}

function bearerToken(
  role: UserRole,
  userId = "user-1",
  organisationId = "org-1"
): string {
  return `Bearer ${jwt.sign({ organisationId, role }, JWT_SECRET, {
    subject: userId,
    algorithm: "HS256",
  })}`;
}

describe("Email Inbound & Mock API (FR-1.05)", () => {
  beforeEach(() => {
    process.env.JWT_ACCESS_SECRET = JWT_SECRET;
    process.env.EMAIL_WEBHOOK_SECRET = WEBHOOK_SECRET;
    process.env.EMAIL_REPLY_TOKEN_SECRET = REPLY_SECRET;

    vi.clearAllMocks();

    mocks.transaction.mockImplementation(async (callback) =>
      callback({
        inboundEmailMessage: {
          findUnique: mocks.inboundFindUnique,
          create: mocks.inboundCreate,
        },
        ticket: {
          findFirst: mocks.ticketFindFirst,
          create: mocks.ticketCreate,
        },
        ticketEvent: {
          create: mocks.ticketEventCreate,
        },
        ticketComment: {
          create: mocks.ticketCommentCreate,
        },
      })
    );

    mocks.inboundFindUnique.mockResolvedValue(null);
    mocks.userFindUnique.mockResolvedValue({
      id: "res-user-1",
      role: UserRole.RESIDENT,
      name: "Resident One",
      email: "resident1@example.com",
    });
    mocks.residentFindFirst.mockResolvedValue({
      id: "resident-profile-1",
      unit: {
        id: "unit-1",
        propertyId: "prop-1",
      },
    });
    mocks.ticketCreate.mockResolvedValue({
      id: "ticket-new-1",
    });
    mocks.ticketEventCreate.mockResolvedValue({ id: "event-1" });
    mocks.inboundCreate.mockResolvedValue({ id: "inbound-1" });
    mocks.ticketCommentCreate.mockResolvedValue({ id: "comment-1" });
  });

  describe("POST /api/v1/email/inbound", () => {
    it("returns 500 when EMAIL_WEBHOOK_SECRET is missing", async () => {
      delete process.env.EMAIL_WEBHOOK_SECRET;

      const res = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", "a".repeat(64))
        .send({
          organisationId: "org-1",
          messageId: "msg-1",
          senderEmail: "resident1@example.com",
          subject: "Leaking pipe",
          body: "Water under kitchen sink",
        });

      expect(res.status).toBe(500);
    });

    it("returns 401 when webhook signature header is missing or invalid", async () => {
      const payload = {
        organisationId: "org-1",
        messageId: "msg-1",
        senderEmail: "resident1@example.com",
        subject: "Leaking pipe",
        body: "Water under kitchen sink",
      };

      const missingSig = await request(app)
        .post("/api/v1/email/inbound")
        .send(payload);
      expect(missingSig.status).toBe(401);

      const wrongSig = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(payload, "wrong-secret"))
        .send(payload);
      expect(wrongSig.status).toBe(401);
    });

    it("returns 400 when organisationId or required fields are missing", async () => {
      const payload = {
        messageId: "msg-1",
        senderEmail: "resident1@example.com",
        subject: "Missing org",
        body: "Body",
      };

      const res = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(payload))
        .send(payload);

      expect(res.status).toBe(400);
    });

    it("creates a ticket from a validly signed inbound email for a matching resident", async () => {
      const payload = {
        organisationId: "org-1",
        messageId: "msg-create-1",
        senderEmail: "Resident1@Example.com",
        subject: "Broken hallway light",
        body: "The light on floor 2 flickers.",
        priority: TicketPriority.HIGH,
      };

      const res = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", `sha256=${signWebhookBody(payload)}`)
        .send(payload);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        status: "processed",
        action: InboundEmailAction.TICKET_CREATED,
        organisationId: "org-1",
        ticketId: "ticket-new-1",
        commentId: null,
        replyToken: generateEmailReplyToken("org-1", "ticket-new-1"),
      });

      expect(mocks.ticketCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organisationId: "org-1",
          propertyId: "prop-1",
          unitId: "unit-1",
          residentId: "resident-profile-1",
          createdById: "res-user-1",
          priority: TicketPriority.HIGH,
        }),
      });
      expect(mocks.ticketEventCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organisationId: "org-1",
          ticketId: "ticket-new-1",
          toStatus: TicketStatus.NEW,
        }),
      });
      expect(mocks.inboundCreate).toHaveBeenCalledWith({
        data: expect.objectContaining({
          organisationId: "org-1",
          providerMessageId: "msg-create-1",
          action: InboundEmailAction.TICKET_CREATED,
          ticketId: "ticket-new-1",
        }),
      });
    });

    it("rejects ticket creation with 403 for unknown senders and technicians", async () => {
      const payload = {
        organisationId: "org-1",
        messageId: "msg-unauth",
        senderEmail: "outsider@example.com",
        subject: "Help",
        body: "Test",
      };

      mocks.userFindUnique.mockResolvedValueOnce(null);
      const unknownRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(payload))
        .send(payload);
      expect(unknownRes.status).toBe(403);

      mocks.userFindUnique.mockResolvedValueOnce({
        id: "tech-1",
        role: UserRole.TECHNICIAN,
        name: "Tech One",
        email: "tech1@example.com",
      });
      const techPayload = { ...payload, senderEmail: "tech1@example.com" };
      const techRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(techPayload))
        .send(techPayload);
      expect(techRes.status).toBe(403);
    });

    it("threads an email reply onto an existing ticket when reply token is valid", async () => {
      const replyToken = generateEmailReplyToken("org-1", "ticket-existing-1");
      const payload = {
        organisationId: "org-1",
        messageId: "msg-reply-1",
        senderEmail: "resident1@example.com",
        subject: `Re: Broken light [Ref: ${replyToken}]`,
        body: "Still out this morning.",
      };

      mocks.ticketFindFirst.mockResolvedValue({
        id: "ticket-existing-1",
        createdById: "res-user-1",
        assignedToId: "tech-1",
        mergedIntoTicketId: null,
      });

      const res = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(payload))
        .send(payload);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        status: "processed",
        action: InboundEmailAction.COMMENT_ADDED,
        organisationId: "org-1",
        ticketId: "ticket-existing-1",
        commentId: "comment-1",
        replyToken,
      });
      expect(mocks.ticketCommentCreate).toHaveBeenCalledWith({
        data: {
          organisationId: "org-1",
          ticketId: "ticket-existing-1",
          authorId: "res-user-1",
          body: "Still out this morning.",
          visibility: CommentVisibility.PUBLIC,
        },
      });
    });

    it("rejects tampered or cross-tenant reply tokens, merged tickets, and resident INTERNAL replies", async () => {
      const forgedPayload = {
        organisationId: "org-1",
        messageId: "msg-forged",
        senderEmail: "resident1@example.com",
        subject: "Re: Test [Ref: DESKOPS-ticket-1-0000000000000000]",
        body: "Forged token",
      };
      const forgedRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(forgedPayload))
        .send(forgedPayload);
      expect(forgedRes.status).toBe(403);

      const validToken = generateEmailReplyToken("org-1", "ticket-1");
      mocks.ticketFindFirst.mockResolvedValueOnce({
        id: "ticket-1",
        createdById: "res-user-1",
        assignedToId: null,
        mergedIntoTicketId: "ticket-target",
      });
      const mergedPayload = {
        organisationId: "org-1",
        messageId: "msg-merged",
        senderEmail: "resident1@example.com",
        subject: `Re: [${validToken}]`,
        body: "Reply to merged ticket",
      };
      const mergedRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(mergedPayload))
        .send(mergedPayload);
      expect(mergedRes.status).toBe(409);

      mocks.ticketFindFirst.mockResolvedValueOnce({
        id: "ticket-1",
        createdById: "res-user-1",
        assignedToId: null,
        mergedIntoTicketId: null,
      });
      const internalResPayload = {
        organisationId: "org-1",
        messageId: "msg-internal-res",
        senderEmail: "resident1@example.com",
        subject: `Re: [${validToken}]`,
        body: "Should not be internal",
        visibility: CommentVisibility.INTERNAL,
      };
      const internalRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(internalResPayload))
        .send(internalResPayload);
      expect(internalRes.status).toBe(403);
    });

    it("handles duplicate messageId idempotently on fast-path and concurrent P2002 race", async () => {
      const payload = {
        organisationId: "org-1",
        messageId: "msg-dup-1",
        senderEmail: "resident1@example.com",
        subject: "Duplicate",
        body: "Body",
      };

      mocks.inboundFindUnique.mockResolvedValueOnce({
        id: "inbound-1",
        action: InboundEmailAction.TICKET_CREATED,
        ticketId: "ticket-new-1",
        commentId: null,
      });

      const dupFastRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(payload))
        .send(payload);

      expect(dupFastRes.status).toBe(200);
      expect(dupFastRes.body.status).toBe("duplicate_ignored");
      expect(mocks.ticketCreate).not.toHaveBeenCalled();

      // Simulate concurrent P2002 conflict inside transaction
      const p2002 = new Prisma.PrismaClientKnownRequestError("Unique failed", {
        code: "P2002",
        clientVersion: "6.19.3",
      });
      mocks.inboundFindUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: "inbound-1",
          action: InboundEmailAction.TICKET_CREATED,
          ticketId: "ticket-race-1",
          commentId: null,
        });
      mocks.transaction.mockRejectedValueOnce(p2002);

      const raceRes = await request(app)
        .post("/api/v1/email/inbound")
        .set("x-email-signature", signWebhookBody(payload))
        .send(payload);

      expect(raceRes.status).toBe(200);
      expect(raceRes.body).toEqual(
        expect.objectContaining({
          status: "duplicate_ignored",
          ticketId: "ticket-race-1",
        })
      );
    });
  });

  describe("POST /api/v1/email/mock", () => {
    it("requires authentication and ADMIN or MANAGER role, and blocks cross-org spoofing", async () => {
      const payload = {
        messageId: "mock-1",
        senderEmail: "resident1@example.com",
        subject: "Mock email ticket",
        body: "Simulated email body",
      };

      const unauth = await request(app).post("/api/v1/email/mock").send(payload);
      expect(unauth.status).toBe(401);

      const residentRes = await request(app)
        .post("/api/v1/email/mock")
        .set("Authorization", bearerToken(UserRole.RESIDENT, "res-user-1"))
        .send(payload);
      expect(residentRes.status).toBe(403);

      const techRes = await request(app)
        .post("/api/v1/email/mock")
        .set("Authorization", bearerToken(UserRole.TECHNICIAN, "tech-1"))
        .send(payload);
      expect(techRes.status).toBe(403);

      const crossOrgRes = await request(app)
        .post("/api/v1/email/mock")
        .set("Authorization", bearerToken(UserRole.ADMIN, "admin-1", "org-1"))
        .send({ ...payload, organisationId: "org-2" });
      expect(crossOrgRes.status).toBe(404);

      const okRes = await request(app)
        .post("/api/v1/email/mock")
        .set("Authorization", bearerToken(UserRole.MANAGER, "mgr-1", "org-1"))
        .send(payload);
      expect(okRes.status).toBe(201);
      expect(okRes.body.organisationId).toBe("org-1");
      expect(okRes.body.action).toBe(InboundEmailAction.TICKET_CREATED);
    });
  });
});
