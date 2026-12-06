import http from "node:http";
import * as jwt from "jsonwebtoken";
import { Server as SocketIOServer, Socket } from "socket.io";
import { CommentVisibility, TicketPriority, TicketStatus, UserRole } from "@prisma/client";
import { prisma } from "../config/prisma";
import type { AuthUser } from "../middleware/auth.middleware";

let ioInstance: SocketIOServer | null = null;

export function getOrgStaffRoom(organisationId: string): string {
  return `org:${organisationId}:staff`;
}

export function getUserRoom(organisationId: string, userId: string): string {
  return `org:${organisationId}:user:${userId}`;
}

export function getTicketPublicRoom(organisationId: string, ticketId: string): string {
  return `org:${organisationId}:ticket:${ticketId}:public`;
}

export function getTicketInternalRoom(organisationId: string, ticketId: string): string {
  return `org:${organisationId}:ticket:${ticketId}:internal`;
}

function getAllowedCorsOrigins(): string[] {
  return process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map((origin) => origin.trim())
    : [
        "http://localhost:3000",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
      ];
}

function extractSocketToken(socket: Socket): string | null {
  const authToken = socket.handshake.auth?.token;
  if (typeof authToken === "string" && authToken.trim()) {
    return authToken.replace(/^Bearer\s+/i, "").trim();
  }

  const header = socket.handshake.headers.authorization;
  if (typeof header === "string" && header.startsWith("Bearer ")) {
    const token = header.slice(7).trim();
    return token || null;
  }

  return null;
}

function verifySocketAuth(socket: Socket): AuthUser | null {
  const secret = process.env.JWT_ACCESS_SECRET;
  if (!secret) {
    return null;
  }

  const token = extractSocketToken(socket);
  if (!token) {
    return null;
  }

  try {
    const decoded = jwt.verify(token, secret, { algorithms: ["HS256"] });
    if (typeof decoded !== "object" || decoded === null) {
      return null;
    }

    const { sub, organisationId, role } = decoded as jwt.JwtPayload & {
      organisationId?: unknown;
      role?: unknown;
    };

    if (
      typeof sub !== "string" ||
      !sub ||
      typeof organisationId !== "string" ||
      !organisationId ||
      typeof role !== "string" ||
      !Object.values(UserRole).includes(role as UserRole)
    ) {
      return null;
    }

    return {
      userId: sub,
      organisationId,
      role: role as UserRole,
    };
  } catch {
    return null;
  }
}

function canJoinTicket(
  auth: AuthUser,
  ticket: { createdById: string; assignedToId: string | null }
): boolean {
  switch (auth.role) {
    case UserRole.ADMIN:
    case UserRole.MANAGER:
      return true;
    case UserRole.RESIDENT:
      return ticket.createdById === auth.userId;
    case UserRole.TECHNICIAN:
      return ticket.assignedToId === auth.userId;
    default:
      return false;
  }
}

export function initSocketServer(httpServer: http.Server): SocketIOServer {
  const allowedOrigins = getAllowedCorsOrigins();

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin) || allowedOrigins.includes("*")) {
          callback(null, true);
          return;
        }
        callback(new Error(`Origin '${origin}' not allowed by CORS policy`));
      },
      credentials: true,
    },
  });

  io.use((socket, next) => {
    const auth = verifySocketAuth(socket);
    if (!auth) {
      next(new Error("Unauthorized"));
      return;
    }
    socket.data.auth = auth;
    next();
  });

  io.on("connection", (socket) => {
    const auth = socket.data.auth as AuthUser;

    socket.join(getUserRoom(auth.organisationId, auth.userId));
    if (auth.role === UserRole.ADMIN || auth.role === UserRole.MANAGER) {
      socket.join(getOrgStaffRoom(auth.organisationId));
    }

    socket.on(
      "ticket:join",
      async (
        ticketId: unknown,
        ack?: (response: { ok: boolean; ticketId?: string; message?: string }) => void
      ) => {
        if (typeof ticketId !== "string" || !ticketId.trim()) {
          ack?.({ ok: false, message: "Invalid ticket ID" });
          return;
        }

        const cleanId = ticketId.trim();
        try {
          const ticket = await prisma.ticket.findFirst({
            where: {
              id: cleanId,
              organisationId: auth.organisationId,
            },
            select: {
              id: true,
              createdById: true,
              assignedToId: true,
            },
          });

          if (!ticket || !canJoinTicket(auth, ticket)) {
            ack?.({ ok: false, message: "Ticket not found" });
            return;
          }

          await socket.join(getTicketPublicRoom(auth.organisationId, ticket.id));
          if (auth.role !== UserRole.RESIDENT) {
            await socket.join(getTicketInternalRoom(auth.organisationId, ticket.id));
          }

          ack?.({ ok: true, ticketId: ticket.id });
        } catch (error) {
          console.error("Socket ticket:join error:", error);
          ack?.({ ok: false, message: "Failed to join ticket room" });
        }
      }
    );

    socket.on(
      "ticket:leave",
      async (ticketId: unknown, ack?: (response: { ok: boolean }) => void) => {
        if (typeof ticketId === "string" && ticketId.trim()) {
          const cleanId = ticketId.trim();
          await socket.leave(getTicketPublicRoom(auth.organisationId, cleanId));
          await socket.leave(getTicketInternalRoom(auth.organisationId, cleanId));
        }
        ack?.({ ok: true });
      }
    );
  });

  ioInstance = io;
  return io;
}

export async function closeSocketServer(): Promise<void> {
  if (!ioInstance) {
    return;
  }
  const current = ioInstance;
  ioInstance = null;
  await new Promise<void>((resolve) => {
    current.close(() => resolve());
  });
}

function evictStaleTicketSockets(params: {
  organisationId: string;
  ticketId: string;
  createdById: string;
  assignedToId: string | null;
}): void {
  if (!ioInstance) {
    return;
  }

  const { organisationId, ticketId, createdById, assignedToId } = params;
  const publicRoom = getTicketPublicRoom(organisationId, ticketId);
  const internalRoom = getTicketInternalRoom(organisationId, ticketId);

  for (const roomName of [publicRoom, internalRoom]) {
    const socketIds = ioInstance.sockets.adapter.rooms.get(roomName);
    if (!socketIds) {
      continue;
    }

    for (const socketId of [...socketIds]) {
      const sock = ioInstance.sockets.sockets.get(socketId);
      const auth = sock?.data.auth as AuthUser | undefined;
      if (!sock || !auth) {
        continue;
      }

      if (auth.organisationId !== organisationId) {
        void sock.leave(publicRoom);
        void sock.leave(internalRoom);
        continue;
      }

      if (auth.role === UserRole.RESIDENT) {
        if (auth.userId !== createdById) {
          void sock.leave(publicRoom);
          void sock.leave(internalRoom);
        } else if (roomName === internalRoom) {
          void sock.leave(internalRoom);
        }
        continue;
      }

      if (auth.role === UserRole.TECHNICIAN && auth.userId !== assignedToId) {
        void sock.leave(publicRoom);
        void sock.leave(internalRoom);
      }
    }
  }
}

function emitToRooms(rooms: Array<string | null | undefined>, event: string, payload: unknown): void {
  if (!ioInstance) {
    return;
  }
  const uniqueRooms = [...new Set(rooms.filter((r): r is string => Boolean(r)))];
  if (uniqueRooms.length === 0) {
    return;
  }
  ioInstance.to(uniqueRooms).emit(event, payload);
}

export function emitTicketCreated(params: {
  organisationId: string;
  ticket: {
    id: string;
    status: TicketStatus;
    priority: TicketPriority;
    title: string;
    createdById: string;
    propertyId: string;
    unitId: string;
    createdAt?: Date | string;
  };
}): void {
  if (!ioInstance) {
    return;
  }
  const { organisationId, ticket } = params;
  emitToRooms(
    [
      getOrgStaffRoom(organisationId),
      getUserRoom(organisationId, ticket.createdById),
    ],
    "ticket:created",
    {
      organisationId,
      ticketId: ticket.id,
      status: ticket.status,
      priority: ticket.priority,
      title: ticket.title,
      createdById: ticket.createdById,
      propertyId: ticket.propertyId,
      unitId: ticket.unitId,
      createdAt: ticket.createdAt
        ? new Date(ticket.createdAt).toISOString()
        : new Date().toISOString(),
    }
  );
}

export function emitTicketAssigned(params: {
  organisationId: string;
  ticketId: string;
  createdById: string;
  assignedToId: string;
  status: TicketStatus;
  technician: { id: string; name: string };
}): void {
  const { organisationId, ticketId, createdById, assignedToId, status, technician } = params;
  evictStaleTicketSockets({
    organisationId,
    ticketId,
    createdById,
    assignedToId,
  });
  emitToRooms(
    [
      getOrgStaffRoom(organisationId),
      getUserRoom(organisationId, createdById),
      getUserRoom(organisationId, assignedToId),
      getTicketPublicRoom(organisationId, ticketId),
      getTicketInternalRoom(organisationId, ticketId),
    ],
    "ticket:assigned",
    {
      organisationId,
      ticketId,
      status,
      assignedToId,
      technician,
    }
  );
}

export function emitTicketStatusUpdated(params: {
  organisationId: string;
  ticketId: string;
  createdById: string;
  assignedToId: string | null;
  fromStatus: TicketStatus;
  toStatus: TicketStatus;
  actorId: string;
  note?: string;
}): void {
  const {
    organisationId,
    ticketId,
    createdById,
    assignedToId,
    fromStatus,
    toStatus,
    actorId,
    note,
  } = params;

  evictStaleTicketSockets({
    organisationId,
    ticketId,
    createdById,
    assignedToId,
  });

  emitToRooms(
    [
      getOrgStaffRoom(organisationId),
      getUserRoom(organisationId, createdById),
      assignedToId ? getUserRoom(organisationId, assignedToId) : null,
      getTicketPublicRoom(organisationId, ticketId),
      getTicketInternalRoom(organisationId, ticketId),
    ],
    "ticket:status_updated",
    {
      organisationId,
      ticketId,
      fromStatus,
      toStatus,
      actorId,
      note: note ?? null,
    }
  );
}

export function emitCommentCreated(params: {
  organisationId: string;
  ticketId: string;
  createdById: string;
  assignedToId: string | null;
  comment: {
    id: string;
    authorId: string;
    visibility: CommentVisibility;
    body: string;
    temperatureReading?: unknown;
    createdAt?: Date | string;
    author?: { id: string; name: string; role: UserRole };
  };
}): void {
  if (!ioInstance) {
    return;
  }
  const { organisationId, ticketId, createdById, assignedToId, comment } = params;

  // Enforce comment visibility strictly: INTERNAL comments never reach resident user rooms or public ticket rooms.
  const targetRooms =
    comment.visibility === CommentVisibility.INTERNAL
      ? [
          getOrgStaffRoom(organisationId),
          assignedToId ? getUserRoom(organisationId, assignedToId) : null,
          getTicketInternalRoom(organisationId, ticketId),
        ]
      : [
          getOrgStaffRoom(organisationId),
          getUserRoom(organisationId, createdById),
          assignedToId ? getUserRoom(organisationId, assignedToId) : null,
          getTicketPublicRoom(organisationId, ticketId),
          getTicketInternalRoom(organisationId, ticketId),
        ];

  emitToRooms(targetRooms, "comment:created", {
    organisationId,
    ticketId,
    comment: {
      id: comment.id,
      authorId: comment.authorId,
      visibility: comment.visibility,
      body: comment.body,
      temperatureReading: comment.temperatureReading ?? null,
      createdAt: comment.createdAt
        ? new Date(comment.createdAt).toISOString()
        : new Date().toISOString(),
      ...(comment.author ? { author: comment.author } : {}),
    },
  });
}

export function emitTicketMerged(params: {
  organisationId: string;
  targetTicketId: string;
  duplicateTicketId: string;
  actorId: string;
  commentsTransferred: number;
  watchersTransferred: number;
  watchersDeduplicated: number;
  targetCreatedById: string;
  targetAssignedToId: string | null;
  duplicateCreatedById: string;
  duplicateAssignedToId: string | null;
}): void {
  const {
    organisationId,
    targetTicketId,
    duplicateTicketId,
    actorId,
    commentsTransferred,
    watchersTransferred,
    watchersDeduplicated,
    targetCreatedById,
    targetAssignedToId,
    duplicateCreatedById,
    duplicateAssignedToId,
  } = params;

  emitToRooms(
    [
      getOrgStaffRoom(organisationId),
      getUserRoom(organisationId, targetCreatedById),
      targetAssignedToId ? getUserRoom(organisationId, targetAssignedToId) : null,
      getUserRoom(organisationId, duplicateCreatedById),
      duplicateAssignedToId ? getUserRoom(organisationId, duplicateAssignedToId) : null,
      getTicketPublicRoom(organisationId, targetTicketId),
      getTicketInternalRoom(organisationId, targetTicketId),
      getTicketPublicRoom(organisationId, duplicateTicketId),
      getTicketInternalRoom(organisationId, duplicateTicketId),
    ],
    "ticket:merged",
    {
      organisationId,
      targetTicketId,
      duplicateTicketId,
      actorId,
      commentsTransferred,
      watchersTransferred,
      watchersDeduplicated,
    }
  );
}
