import http from "node:http";
import { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jwt from "jsonwebtoken";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { CommentVisibility, UserRole } from "@prisma/client";

const mocks = vi.hoisted(() => ({
  ticketFindFirst: vi.fn(),
}));

vi.mock("../config/prisma", () => ({
  prisma: {
    ticket: {
      findFirst: mocks.ticketFindFirst,
    },
  },
}));

import {
  closeSocketServer,
  emitCommentCreated,
  emitTicketAssigned,
  emitTicketStatusUpdated,
  initSocketServer,
} from "./socket";

const SECRET = "socket-unit-test-secret";

function signToken(
  role: string,
  userId: string,
  organisationId = "org-1",
  expiresIn: jwt.SignOptions["expiresIn"] = "1h"
): string {
  return jwt.sign({ organisationId, role }, SECRET, {
    subject: userId,
    algorithm: "HS256",
    expiresIn,
  });
}

function connectClient(
  url: string,
  opts: { token?: string; authHeader?: string }
): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      ...(opts.token !== undefined ? { auth: { token: opts.token } } : {}),
      ...(opts.authHeader !== undefined
        ? { extraHeaders: { authorization: opts.authHeader } }
        : {}),
    });

    client.on("connect", () => resolve(client));
    client.on("connect_error", (err) => {
      client.close();
      reject(err);
    });
  });
}

describe("Socket.io Auth, Rooms, and Visibility (FR-1.06)", () => {
  let httpServer: http.Server;
  let baseUrl: string;
  const clients: ClientSocket[] = [];

  beforeEach(async () => {
    process.env.JWT_ACCESS_SECRET = SECRET;
    vi.clearAllMocks();

    httpServer = http.createServer();
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    for (const c of clients) {
      c.disconnect();
    }
    clients.length = 0;
    await closeSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  it("rejects missing, malformed, and expired JWT handshakes", async () => {
    await expect(connectClient(baseUrl, {})).rejects.toThrow("Unauthorized");
    await expect(connectClient(baseUrl, { token: "not-a-jwt" })).rejects.toThrow(
      "Unauthorized"
    );

    const expired = signToken(UserRole.ADMIN, "admin-1", "org-1", -10);
    await expect(connectClient(baseUrl, { token: expired })).rejects.toThrow(
      "Unauthorized"
    );

    const badRole = signToken("SUPERUSER", "u-1", "org-1");
    await expect(connectClient(baseUrl, { token: badRole })).rejects.toThrow(
      "Unauthorized"
    );
  });

  it("enforces tenant isolation and role checks on ticket:join", async () => {
    const adminA = await connectClient(baseUrl, {
      authHeader: `Bearer ${signToken(UserRole.ADMIN, "admin-a", "org-a")}`,
    });
    const res1 = await connectClient(baseUrl, {
      token: signToken(UserRole.RESIDENT, "res-1", "org-a"),
    });
    const res2 = await connectClient(baseUrl, {
      token: signToken(UserRole.RESIDENT, "res-2", "org-a"),
    });
    const tech2 = await connectClient(baseUrl, {
      token: signToken(UserRole.TECHNICIAN, "tech-2", "org-a"),
    });
    const adminB = await connectClient(baseUrl, {
      token: signToken(UserRole.ADMIN, "admin-b", "org-b"),
    });
    clients.push(adminA, res1, res2, tech2, adminB);

    mocks.ticketFindFirst.mockImplementation(async ({ where }) => {
      if (where.id === "t-1" && where.organisationId === "org-a") {
        return {
          id: "t-1",
          createdById: "res-1",
          assignedToId: "tech-1",
        };
      }
      return null;
    });

    const ack = (c: ClientSocket, ticketId: string) =>
      new Promise<{ ok: boolean; ticketId?: string }>((resolve) =>
        c.emit("ticket:join", ticketId, resolve)
      );

    expect(await ack(adminA, "t-1")).toEqual({ ok: true, ticketId: "t-1" });
    expect(await ack(res1, "t-1")).toEqual({ ok: true, ticketId: "t-1" });
    expect(await ack(res2, "t-1")).toEqual({ ok: false, message: "Ticket not found" });
    expect(await ack(tech2, "t-1")).toEqual({ ok: false, message: "Ticket not found" });
    expect(await ack(adminB, "t-1")).toEqual({ ok: false, message: "Ticket not found" });
  });

  it("prevents INTERNAL comments from reaching RESIDENT while delivering PUBLIC comments", async () => {
    const adminA = await connectClient(baseUrl, {
      token: signToken(UserRole.ADMIN, "admin-a", "org-a"),
    });
    const tech1 = await connectClient(baseUrl, {
      token: signToken(UserRole.TECHNICIAN, "tech-1", "org-a"),
    });
    const res1 = await connectClient(baseUrl, {
      token: signToken(UserRole.RESIDENT, "res-1", "org-a"),
    });
    const adminB = await connectClient(baseUrl, {
      token: signToken(UserRole.ADMIN, "admin-b", "org-b"),
    });
    clients.push(adminA, tech1, res1, adminB);

    mocks.ticketFindFirst.mockResolvedValue({
      id: "t-1",
      createdById: "res-1",
      assignedToId: "tech-1",
    });

    await Promise.all([
      new Promise((resolve) => res1.emit("ticket:join", "t-1", resolve)),
      new Promise((resolve) => tech1.emit("ticket:join", "t-1", resolve)),
    ]);

    const received: Record<string, Array<{ comment: { id: string; visibility: string } }>> = {
      adminA: [],
      tech1: [],
      res1: [],
      adminB: [],
    };
    adminA.on("comment:created", (p) => received.adminA.push(p));
    tech1.on("comment:created", (p) => received.tech1.push(p));
    res1.on("comment:created", (p) => received.res1.push(p));
    adminB.on("comment:created", (p) => received.adminB.push(p));

    emitCommentCreated({
      organisationId: "org-a",
      ticketId: "t-1",
      createdById: "res-1",
      assignedToId: "tech-1",
      comment: {
        id: "c-internal",
        authorId: "admin-a",
        visibility: CommentVisibility.INTERNAL,
        body: "Internal inspection notes",
        createdAt: new Date(),
      },
    });

    emitCommentCreated({
      organisationId: "org-a",
      ticketId: "t-1",
      createdById: "res-1",
      assignedToId: "tech-1",
      comment: {
        id: "c-public",
        authorId: "admin-a",
        visibility: CommentVisibility.PUBLIC,
        body: "Public status update",
        createdAt: new Date(),
      },
    });

    await new Promise((r) => setTimeout(r, 150));

    expect(received.adminA.map((e) => e.comment.id)).toEqual(["c-internal", "c-public"]);
    expect(received.tech1.map((e) => e.comment.id)).toEqual(["c-internal", "c-public"]);
    expect(received.res1.map((e) => e.comment.id)).toEqual(["c-public"]);
    expect(received.adminB).toHaveLength(0);
  });

  it("evicts stale technician ticket-room membership after reassignment", async () => {
    const tech1 = await connectClient(baseUrl, {
      token: signToken(UserRole.TECHNICIAN, "tech-1", "org-a"),
    });
    const tech2 = await connectClient(baseUrl, {
      token: signToken(UserRole.TECHNICIAN, "tech-2", "org-a"),
    });
    clients.push(tech1, tech2);

    mocks.ticketFindFirst.mockResolvedValue({
      id: "t-reassign",
      createdById: "res-1",
      assignedToId: "tech-1",
    });

    const joinRes = await new Promise<{ ok: boolean }>((resolve) =>
      tech1.emit("ticket:join", "t-reassign", resolve)
    );
    expect(joinRes.ok).toBe(true);

    const tech1AfterEvents: string[] = [];
    const tech2AfterEvents: string[] = [];

    emitTicketAssigned({
      organisationId: "org-a",
      ticketId: "t-reassign",
      createdById: "res-1",
      assignedToId: "tech-2",
      status: "ASSIGNED" as never,
      technician: { id: "tech-2", name: "Tech Two" },
    });

    await new Promise((r) => setTimeout(r, 80));

    tech1.on("ticket:status_updated", () => tech1AfterEvents.push("status"));
    tech1.on("comment:created", () => tech1AfterEvents.push("comment"));
    tech2.on("ticket:status_updated", () => tech2AfterEvents.push("status"));
    tech2.on("comment:created", () => tech2AfterEvents.push("comment"));

    emitTicketStatusUpdated({
      organisationId: "org-a",
      ticketId: "t-reassign",
      createdById: "res-1",
      assignedToId: "tech-2",
      fromStatus: "ASSIGNED" as never,
      toStatus: "IN_PROGRESS" as never,
      actorId: "tech-2",
    });
    emitCommentCreated({
      organisationId: "org-a",
      ticketId: "t-reassign",
      createdById: "res-1",
      assignedToId: "tech-2",
      comment: {
        id: "c-after-reassign",
        authorId: "tech-2",
        visibility: CommentVisibility.INTERNAL,
        body: "Working now",
        createdAt: new Date(),
      },
    });

    await new Promise((r) => setTimeout(r, 120));

    expect(tech1AfterEvents).toHaveLength(0);
    expect(tech2AfterEvents).toEqual(["status", "comment"]);
  });
});
