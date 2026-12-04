import http from "node:http";
import { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { CommentVisibility, TicketPriority, TicketStatus } from "@prisma/client";
import app from "../../src/app";
import { prisma } from "../../src/config/prisma";
import { closeSocketServer, initSocketServer } from "../../src/realtime/socket";
import {
  assertIntegrationEnv,
  cleanTestDatabase,
  createSeededTicket,
  loginAndGetToken,
  OrgFixture,
  seedOrganisationFixture,
} from "./helpers";

function connectSocket(url: string, token?: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      ...(token ? { auth: { token } } : {}),
    });

    client.on("connect", () => resolve(client));
    client.on("connect_error", (err) => {
      client.close();
      reject(err);
    });
  });
}

function waitForEvent<T>(
  socket: ClientSocket,
  event: string,
  predicate: (payload: T) => boolean = () => true,
  timeoutMs = 3000
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, onEvent);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);

    const onEvent = (payload: T) => {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(event, onEvent);
        resolve(payload);
      }
    };

    socket.on(event, onEvent);
  });
}

describe("FR-1.06 Real-Time Socket.io PostgreSQL Integration", () => {
  let httpServer: http.Server;
  let baseUrl: string;
  const openSockets: ClientSocket[] = [];

  let orgA: OrgFixture;
  let orgB: OrgFixture;
  let adminAToken: string;
  let managerAToken: string;
  let tech1AToken: string;
  let tech2AToken: string;
  let res1AToken: string;
  let res2AToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    assertIntegrationEnv();

    httpServer = http.createServer(app);
    initSocketServer(httpServer);
    await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
    const addr = httpServer.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    await cleanTestDatabase();
    orgA = await seedOrganisationFixture("OrgA");
    orgB = await seedOrganisationFixture("OrgB");

    [
      adminAToken,
      managerAToken,
      tech1AToken,
      tech2AToken,
      res1AToken,
      res2AToken,
      adminBToken,
    ] = await Promise.all([
      loginAndGetToken(app, orgA.organisationId, orgA.admin),
      loginAndGetToken(app, orgA.organisationId, orgA.manager),
      loginAndGetToken(app, orgA.organisationId, orgA.technician1),
      loginAndGetToken(app, orgA.organisationId, orgA.technician2),
      loginAndGetToken(app, orgA.organisationId, orgA.resident1),
      loginAndGetToken(app, orgA.organisationId, orgA.resident2),
      loginAndGetToken(app, orgB.organisationId, orgB.admin),
    ]);
  });

  afterEach(() => {
    for (const socket of openSockets) {
      socket.disconnect();
    }
    openSockets.length = 0;
  });

  afterAll(async () => {
    await closeSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    await prisma.$disconnect();
  });

  it("rejects unauthenticated socket connections", async () => {
    await expect(connectSocket(baseUrl)).rejects.toThrow("Unauthorized");
    await expect(connectSocket(baseUrl, "invalid.jwt.token")).rejects.toThrow(
      "Unauthorized"
    );
  });

  it("broadcasts lifecycle, comment, and merge events after DB commits while enforcing tenant isolation and comment visibility", async () => {
    const [adminASock, tech1Sock, tech2Sock, res1Sock, res2Sock, adminBSock] =
      await Promise.all([
        connectSocket(baseUrl, adminAToken),
        connectSocket(baseUrl, tech1AToken),
        connectSocket(baseUrl, tech2AToken),
        connectSocket(baseUrl, res1AToken),
        connectSocket(baseUrl, res2AToken),
        connectSocket(baseUrl, adminBToken),
      ]);
    openSockets.push(adminASock, tech1Sock, tech2Sock, res1Sock, res2Sock, adminBSock);

    const orgBEvents: string[] = [];
    const res2Events: string[] = [];
    const tech2Events: string[] = [];
    for (const evt of [
      "ticket:created",
      "ticket:assigned",
      "ticket:status_updated",
      "comment:created",
      "ticket:merged",
    ]) {
      adminBSock.on(evt, () => orgBEvents.push(evt));
      res2Sock.on(evt, () => res2Events.push(evt));
      tech2Sock.on(evt, () => tech2Events.push(evt));
    }

    // 1. Ticket creation emits ticket:created to Org A staff + creator resident
    const adminCreatedPromise = waitForEvent<{ ticketId: string; status: string }>(
      adminASock,
      "ticket:created"
    );
    const res1CreatedPromise = waitForEvent<{ ticketId: string }>(
      res1Sock,
      "ticket:created"
    );

    const createRes = await request(app)
      .post("/api/v1/tickets")
      .set("Authorization", `Bearer ${res1AToken}`)
      .send({
        propertyId: orgA.propertyId,
        unitId: orgA.unitId,
        title: "Socket Realtime Ticket",
        description: "Testing live broadcasts",
        priority: TicketPriority.MEDIUM,
        requiredSkillId: orgA.skillId,
      });
    expect(createRes.status).toBe(201);
    const ticketId = createRes.body.ticket.id as string;

    const [adminCreated, res1Created] = await Promise.all([
      adminCreatedPromise,
      res1CreatedPromise,
    ]);
    expect(adminCreated.ticketId).toBe(ticketId);
    expect(res1Created.ticketId).toBe(ticketId);

    // Join ticket room as resident1 (only public) & verify orgB cannot join
    const res1JoinAck = await new Promise<{ ok: boolean }>((resolve) =>
      res1Sock.emit("ticket:join", ticketId, resolve)
    );
    expect(res1JoinAck.ok).toBe(true);

    const orgBJoinAck = await new Promise<{ ok: boolean }>((resolve) =>
      adminBSock.emit("ticket:join", ticketId, resolve)
    );
    expect(orgBJoinAck.ok).toBe(false);

    // 2. Status update: NEW -> TRIAGED
    const statusPromise = waitForEvent<{
      ticketId: string;
      fromStatus: string;
      toStatus: string;
    }>(res1Sock, "ticket:status_updated");

    const triageRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/status`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ status: TicketStatus.TRIAGED, note: "Ready to assign" });
    expect(triageRes.status).toBe(200);

    const statusPayload = await statusPromise;
    expect(statusPayload.ticketId).toBe(ticketId);
    expect(statusPayload.fromStatus).toBe(TicketStatus.NEW);
    expect(statusPayload.toStatus).toBe(TicketStatus.TRIAGED);

    // 3. Failed assignment to technician2 (no skill/coverage) emits NO event
    const failedAssign = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ technicianId: orgA.technician2.id });
    expect(failedAssign.status).toBe(400);

    // Valid assignment to technician1 emits ticket:assigned
    const tech1AssignedPromise = waitForEvent<{
      ticketId: string;
      assignedToId: string;
    }>(tech1Sock, "ticket:assigned");
    const assignRes = await request(app)
      .patch(`/api/v1/tickets/${ticketId}/assign`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({ technicianId: orgA.technician1.id });
    expect(assignRes.status).toBe(200);
    const assignPayload = await tech1AssignedPromise;
    expect(assignPayload.ticketId).toBe(ticketId);
    expect(assignPayload.assignedToId).toBe(orgA.technician1.id);

    // Tech1 joins ticket room
    const tech1JoinAck = await new Promise<{ ok: boolean }>((resolve) =>
      tech1Sock.emit("ticket:join", ticketId, resolve)
    );
    expect(tech1JoinAck.ok).toBe(true);

    // 4. Comments: INTERNAL must reach Admin + Tech1 but NEVER Resident1; PUBLIC reaches all three
    const res1Comments: Array<{ comment: { id: string; visibility: string } }> = [];
    const tech1Comments: Array<{ comment: { id: string; visibility: string } }> = [];
    const adminAComments: Array<{ comment: { id: string; visibility: string } }> = [];
    res1Sock.on("comment:created", (p) => res1Comments.push(p));
    tech1Sock.on("comment:created", (p) => tech1Comments.push(p));
    adminASock.on("comment:created", (p) => adminAComments.push(p));

    const internalCommentRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/comments`)
      .set("Authorization", `Bearer ${managerAToken}`)
      .send({
        body: "Internal staff escalation note",
        visibility: CommentVisibility.INTERNAL,
      });
    expect(internalCommentRes.status).toBe(201);

    const publicCommentRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/comments`)
      .set("Authorization", `Bearer ${tech1AToken}`)
      .send({
        body: "We are on our way",
        visibility: CommentVisibility.PUBLIC,
      });
    expect(publicCommentRes.status).toBe(201);

    // 5. Merge duplicate ticket into ticketId -> emits ticket:merged
    const dupTicket = await createSeededTicket({
      organisationId: orgA.organisationId,
      propertyId: orgA.propertyId,
      unitId: orgA.unitId,
      createdById: orgA.resident1.id,
      status: TicketStatus.NEW,
      title: "Duplicate to merge",
    });

    const mergePromise = waitForEvent<{
      targetTicketId: string;
      duplicateTicketId: string;
    }>(res1Sock, "ticket:merged");

    const mergeRes = await request(app)
      .post(`/api/v1/tickets/${ticketId}/merge`)
      .set("Authorization", `Bearer ${adminAToken}`)
      .send({ duplicateTicketId: dupTicket.id });
    expect(mergeRes.status).toBe(200);

    const mergePayload = await mergePromise;
    expect(mergePayload.targetTicketId).toBe(ticketId);
    expect(mergePayload.duplicateTicketId).toBe(dupTicket.id);

    await new Promise((r) => setTimeout(r, 150));

    expect(adminAComments.map((c) => c.comment.visibility)).toEqual([
      CommentVisibility.INTERNAL,
      CommentVisibility.PUBLIC,
    ]);
    expect(tech1Comments.map((c) => c.comment.visibility)).toEqual([
      CommentVisibility.INTERNAL,
      CommentVisibility.PUBLIC,
    ]);
    expect(res1Comments.map((c) => c.comment.visibility)).toEqual([
      CommentVisibility.PUBLIC,
    ]);

    expect(orgBEvents).toHaveLength(0);
    expect(res2Events).toHaveLength(0);
    expect(tech2Events).toHaveLength(0);
  });
});
