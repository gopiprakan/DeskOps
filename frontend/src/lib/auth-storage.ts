import { AuthSession } from "../types/api";

const STORAGE_KEY = "deskops.auth.session";

type Listener = (session: AuthSession | null) => void;
const listeners = new Set<Listener>();

export function getStoredSession(): AuthSession | null {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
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

export function setStoredSession(session: AuthSession | null): void {
  try {
    if (session) {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(session));
    } else {
      window.sessionStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability in constrained browser modes
  }
  for (const listener of listeners) {
    listener(session);
  }
}

export function subscribeAuthSession(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
