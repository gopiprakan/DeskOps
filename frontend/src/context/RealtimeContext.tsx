import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { io, Socket } from "socket.io-client";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { getApiBaseUrl } from "../lib/api-client";

interface RealtimeEventNotice {
  id: string;
  label: string;
  ticketId?: string;
}

interface RealtimeContextValue {
  connected: boolean;
  lastNotice: RealtimeEventNotice | null;
  joinTicket: (ticketId: string) => void;
  leaveTicket: (ticketId: string) => void;
  clearNotice: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue>({
  connected: false,
  lastNotice: null,
  joinTicket: () => {},
  leaveTicket: () => {},
  clearNotice: () => {},
});

export function RealtimeProvider({ children }: { children: React.ReactNode }) {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const socketRef = useRef<Socket | null>(null);
  const joinedTicketsRef = useRef<Set<string>>(new Set());

  const [connected, setConnected] = useState(false);
  const [lastNotice, setLastNotice] = useState<RealtimeEventNotice | null>(null);

  useEffect(() => {
    const token = session?.accessToken;
    if (!token) {
      socketRef.current?.disconnect();
      socketRef.current = null;
      setConnected(false);
      return;
    }

    const baseUrl = getApiBaseUrl() || window.location.origin;
    const socket = io(baseUrl, {
      auth: { token },
      transports: ["websocket", "polling"],
      autoConnect: true,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      for (const tid of joinedTicketsRef.current) {
        socket.emit("ticket:join", tid);
      }
    });

    socket.on("disconnect", () => {
      setConnected(false);
    });

    socket.on("ticket:created", (payload: { ticketId?: string; title?: string }) => {
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
      setLastNotice({
        id: crypto.randomUUID(),
        label: `New ticket created: ${payload.title ?? payload.ticketId ?? ""}`,
        ticketId: payload.ticketId,
      });
    });

    socket.on("ticket:assigned", (payload: { ticketId?: string }) => {
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
      if (payload.ticketId) {
        void queryClient.invalidateQueries({ queryKey: ["ticket", payload.ticketId] });
        void queryClient.invalidateQueries({
          queryKey: ["ticket-history", payload.ticketId],
        });
      }
      setLastNotice({
        id: crypto.randomUUID(),
        label: `Technician assigned on ticket ${payload.ticketId ?? ""}`,
        ticketId: payload.ticketId,
      });
    });

    socket.on(
      "ticket:status_updated",
      (payload: { ticketId?: string; toStatus?: string }) => {
        void queryClient.invalidateQueries({ queryKey: ["tickets"] });
        if (payload.ticketId) {
          void queryClient.invalidateQueries({
            queryKey: ["ticket", payload.ticketId],
          });
          void queryClient.invalidateQueries({
            queryKey: ["ticket-history", payload.ticketId],
          });
        }
        setLastNotice({
          id: crypto.randomUUID(),
          label: `Ticket updated to ${payload.toStatus ?? "new status"}`,
          ticketId: payload.ticketId,
        });
      }
    );

    socket.on("comment:created", (payload: { ticketId?: string }) => {
      if (payload.ticketId) {
        void queryClient.invalidateQueries({
          queryKey: ["ticket-comments", payload.ticketId],
        });
      }
      setLastNotice({
        id: crypto.randomUUID(),
        label: `New comment added to ticket ${payload.ticketId ?? ""}`,
        ticketId: payload.ticketId,
      });
    });

    socket.on(
      "ticket:merged",
      (payload: { targetTicketId?: string; duplicateTicketId?: string }) => {
        void queryClient.invalidateQueries({ queryKey: ["tickets"] });
        for (const tid of [payload.targetTicketId, payload.duplicateTicketId]) {
          if (tid) {
            void queryClient.invalidateQueries({ queryKey: ["ticket", tid] });
            void queryClient.invalidateQueries({ queryKey: ["ticket-history", tid] });
            void queryClient.invalidateQueries({ queryKey: ["ticket-comments", tid] });
            void queryClient.invalidateQueries({ queryKey: ["ticket-watchers", tid] });
          }
        }
        setLastNotice({
          id: crypto.randomUUID(),
          label: `Ticket ${payload.duplicateTicketId ?? ""} merged into ${payload.targetTicketId ?? ""}`,
          ticketId: payload.targetTicketId,
        });
      }
    );

    return () => {
      socket.disconnect();
      if (socketRef.current === socket) {
        socketRef.current = null;
      }
      setConnected(false);
    };
  }, [session?.accessToken, queryClient]);

  const joinTicket = useCallback((ticketId: string) => {
    joinedTicketsRef.current.add(ticketId);
    if (socketRef.current?.connected) {
      socketRef.current.emit("ticket:join", ticketId);
    }
  }, []);

  const leaveTicket = useCallback((ticketId: string) => {
    joinedTicketsRef.current.delete(ticketId);
    if (socketRef.current?.connected) {
      socketRef.current.emit("ticket:leave", ticketId);
    }
  }, []);

  const clearNotice = useCallback(() => setLastNotice(null), []);

  return (
    <RealtimeContext.Provider
      value={{
        connected,
        lastNotice,
        joinTicket,
        leaveTicket,
        clearNotice,
      }}
    >
      {children}
    </RealtimeContext.Provider>
  );
}

export function useRealtime(): RealtimeContextValue {
  return useContext(RealtimeContext);
}
