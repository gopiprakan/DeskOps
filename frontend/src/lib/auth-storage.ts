import { AuthSession } from "../types/api";

export const AUTH_STORAGE_KEY = "deskops.auth.session";
const AUTH_CHANNEL_NAME = "deskops-auth";

type Listener = (session: AuthSession | null) => void;
const listeners = new Set<Listener>();

function parseSessionRaw(raw: string | null): AuthSession | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      typeof parsed.accessToken === "string" &&
      typeof parsed.refreshToken === "string" &&
      parsed.user &&
      typeof parsed.user.id === "string" &&
      typeof parsed.user.organisationId === "string" &&
      typeof parsed.user.role === "string"
    ) {
      return parsed as AuthSession;
    }
    return null;
  } catch {
    return null;
  }
}

export function getStoredSession(): AuthSession | null {
  try {
    return parseSessionRaw(window.localStorage.getItem(AUTH_STORAGE_KEY));
  } catch {
    return null;
  }
}

function notifyLocalListeners(session: AuthSession | null): void {
  for (const listener of listeners) {
    listener(session);
  }
}

function broadcastSessionSync(): void {
  if (typeof BroadcastChannel === "undefined") {
    return;
  }
  try {
    const channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
    channel.postMessage({ type: "SESSION_SYNC" });
    channel.close();
  } catch {
    // Ignore BroadcastChannel unavailability in restricted contexts
  }
}

export function setStoredSession(session: AuthSession | null): void {
  try {
    if (session) {
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    } else {
      window.localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability in constrained browser modes
  }
  notifyLocalListeners(session);
  broadcastSessionSync();
}

export function subscribeAuthSession(listener: Listener): () => void {
  listeners.add(listener);

  const onStorage = (event: StorageEvent) => {
    if (event.key === AUTH_STORAGE_KEY || event.key === null) {
      listener(getStoredSession());
    }
  };

  window.addEventListener("storage", onStorage);

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(AUTH_CHANNEL_NAME);
      channel.onmessage = () => {
        listener(getStoredSession());
      };
    } catch {
      channel = null;
    }
  }

  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
    if (channel) {
      channel.close();
    }
  };
}
