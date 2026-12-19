/**
 * The signed-in staff session, as the browser holds it.
 *
 * There is no server session: the site is static, so a page can only ask
 * localStorage who is signed in. That check is UX, never security — the API
 * answers 401 and 403 on every call, so a tampered entry here buys nothing.
 *
 * The older admin pages each carry their own copy of this logic, and those
 * copies differ slightly. They are left alone on purpose: unifying how a
 * session is read and cleared is a change to sign-in behaviour, and belongs in
 * its own commit rather than inside a feature.
 */
import { STORAGE_PREFIX } from "../../data/site";
import { isStaffRole, type StaffRole } from "./roles";

export const API_BASE =
  import.meta.env.PUBLIC_API_BASE_URL ?? "http://localhost:4001";

export const AUTH_STORAGE_KEY = `${STORAGE_PREFIX}.auth`;
const STORAGE_KEY = AUTH_STORAGE_KEY;

/** The signed-in person as the API's session response names them. */
export type SessionUser = {
  id: string;
  name: string;
  role: StaffRole;
  /** Whether two-step login is on for this account. */
  twoStep: boolean;
};

/** What login, two-step verify/activate, set-password and refresh answer once a session exists. */
export type SessionResponse = {
  token: string;
  expiresIn: number;
  endsIn?: number;
  user: SessionUser;
};

export type StoredAuth = {
  token: string;
  /** When the token lapses unless renewed (the inactivity timeout). */
  expiresAt: number;
  /** When the session ends however active the person is; absent in older entries. */
  endsAt?: number;
  /** When this token was stored, so renewal can be held to once a minute. */
  issuedAt?: number;
  user: SessionUser & {
  };
};

/**
 * Remembers a signed-in session. Storage can be unavailable (private browsing,
 * blocked site data), and that must not stop the sign-in from completing — the
 * bearer token is what matters and the page is about to navigate anyway.
 */
export function storeSession(data: SessionResponse): void {
  const now = Date.now();
  const stored: StoredAuth = {
    token: data.token,
    expiresAt: now + data.expiresIn * 1000,
    issuedAt: now,
    user: data.user,
  };
  if (typeof data.endsIn === "number") stored.endsAt = now + data.endsIn * 1000;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {}
}

/**
 * Trades the current token for a fresh one (POST /auth/refresh), which keeps
 * the session going while the person is active. "ended" means the API refused:
 * the session is over, or the account may no longer sign in. "failed" is a
 * network or server trouble, worth trying again on the next activity.
 */
export async function renewSession(): Promise<"renewed" | "ended" | "failed"> {
  const auth = readAuth();
  if (!auth) return "ended";
  try {
    const response = await fetch(`${API_BASE}/auth/refresh`, {
      method: "POST",
      headers: { authorization: `Bearer ${auth.token}` },
    });
    if (response.status === 401) return "ended";
    if (!response.ok) return "failed";
    storeSession(await response.json());
    return "renewed";
  } catch {
    return "failed";
  }
}

/** The stored session, or null when there is none, it has expired, or it is unreadable. */
export function readAuth(): StoredAuth | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;

    const parsed = JSON.parse(raw) as StoredAuth;
    if (!parsed?.token || !parsed?.expiresAt || parsed.expiresAt <= Date.now()) {
      localStorage.removeItem(STORAGE_KEY);
      return null;
    }

    return parsed;
  } catch {
    // Unparseable is the same as absent, and is not worth keeping.
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {}
    return null;
  }
}

/** The signed-in person's staff role, or null when signed out (or the entry predates roles). */
export const staffRole = (auth: StoredAuth | null): StaffRole | null =>
  isStaffRole(auth?.user?.role) ? auth.user.role : null;

/** Changes the stored person in place (after turning two-step on or off), keeping the token. */
export function updateStoredUser(changes: Partial<SessionUser>): void {
  const auth = readAuth();
  if (!auth) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...auth, user: { ...auth.user, ...changes } }));
  } catch {}
}

// --- Temporary shims: the staff pages still import these until they move to AdminLayout and `can()`. ---

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const auth = readAuth();
  return auth ? { authorization: `Bearer ${auth.token}`, ...extra } : { ...extra };
}

/** Forgets the stored session without going anywhere. */
export function clearSession(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {}
}

/** Sends the visitor to sign in again, forgetting whatever was stored. */
export function signOut(): void {
  clearSession();
  window.location.href = "/login";
}

/**
 * Every admin fetch goes through here so a session that expired mid-visit ends
 * at the sign-in page rather than in a silent failure.
 */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: { ...authHeaders(), ...(init.headers as Record<string, string>) },
  });

  if (response.status === 401) signOut();
  return response;
}

/** The API's error body is written for a person, so it is shown as it comes. */
export async function errorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const body = await response.json();
    return typeof body?.error === "string" ? body.error : fallback;
  } catch {
    return fallback;
  }
}
