import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { DAY_MS } from "../util/time.ts";

const COOKIE = "herald_admin";
const COOKIE_PATTERN = new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`);
const SESSION_TTL_MS = 7 * DAY_MS;
/** Failed logins one address may make before it has to wait. */
const FREE_FAILURES = 5;
/**
 * The first wait; it doubles with each further failure, up to MAX_LOCKOUT_MS. An address's failures are
 * forgotten once it stays quiet for as long again after its wait ends (or for this long, before it had to wait).
 */
const FIRST_LOCKOUT_MS = 30_000;
const MAX_LOCKOUT_MS = 15 * 60_000;
/** How many addresses' failures are remembered; past this the oldest are forgotten, so the map stays small. */
const MAX_TRACKED_ADDRESSES = 1000;
/** Methods that change something: they must send JSON, which a cross-site form can't (CSRF protection on top of SameSite). */
const MUTATIONS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

export type LoginResult = { ok: true; cookie: string } | { ok: false; retryAfterSeconds?: number };

/** Why a request may not reach a route. */
export interface Refusal {
  status: 401 | 415;
  error: string;
}

/** The admin panel's sessions. The token they're checked against lives only in createAuth's closure. */
export interface Auth {
  /** Checks a login attempt from `address`; on success, the Set-Cookie value of a new session. */
  login(token: string, req: Request, address: string): LoginResult;
  /** Ends the request's session; returns the Set-Cookie value that clears it. */
  logout(req: Request): string;
  isSignedIn(req: Request): boolean;
  /** Why `req` may not reach a route (public ones need no session), or null if it may. */
  check(req: Request, route: { public?: boolean }): Refusal | null;
}

interface Failures {
  count: number;
  lastAt: number;
}

/** How long an address must wait after its latest failure, once it has had `count`. */
const lockout = (count: number) => (count < FREE_FAILURES ? 0 : Math.min(MAX_LOCKOUT_MS, FIRST_LOCKOUT_MS * 2 ** (count - FREE_FAILURES)));

const digest = (text: string) => createHash("sha256").update(text).digest();

export function createAuth(token: string): Auth {
  const expected = digest(token); // comparing digests keeps timingSafeEqual's lengths equal
  /** Session id → when it expires. Expired ones are dropped when looked up, and at each login. */
  const sessions = new Map<string, number>();
  /** Address → its recent failed logins, oldest address first. */
  const failures = new Map<string, Failures>();

  const sessionOf = (req: Request) => req.headers.get("cookie")?.match(COOKIE_PATTERN)?.[1] ?? null;

  function isSignedIn(req: Request): boolean {
    const id = sessionOf(req);
    const expires = id ? sessions.get(id) : undefined;
    if (expires === undefined) return false;
    if (expires > Date.now()) return true;
    sessions.delete(id!);
    return false;
  }

  /** An address's recent failures, forgetting them once it has stayed quiet long enough. */
  function failuresOf(address: string, now: number): Failures | undefined {
    const f = failures.get(address);
    if (!f) return undefined;
    const wait = lockout(f.count);
    if (now - f.lastAt <= wait + Math.max(wait, FIRST_LOCKOUT_MS)) return f;
    failures.delete(address);
    return undefined;
  }

  function recordFailure(address: string, now: number): void {
    const count = (failuresOf(address, now)?.count ?? 0) + 1;
    failures.delete(address); // re-added last, so the map stays oldest first
    failures.set(address, { count, lastAt: now });
    if (failures.size > MAX_TRACKED_ADDRESSES) failures.delete(failures.keys().next().value!);
  }

  function startSession(now: number): string {
    for (const [id, expires] of sessions) if (expires <= now) sessions.delete(id);
    const id = randomBytes(32).toString("base64url");
    sessions.set(id, now + SESSION_TTL_MS);
    return id;
  }

  return {
    login(given, req, address) {
      const now = Date.now();
      const f = failuresOf(address, now);
      const lockedUntil = f ? f.lastAt + lockout(f.count) : 0;
      if (lockedUntil > now) return { ok: false, retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) };
      if (!timingSafeEqual(digest(given), expected)) {
        recordFailure(address, now);
        return { ok: false };
      }
      failures.delete(address);
      return { ok: true, cookie: cookie(startSession(now), SESSION_TTL_MS / 1000, isHttps(req)) };
    },
    logout(req) {
      const id = sessionOf(req);
      if (id) sessions.delete(id);
      return cookie("", 0, isHttps(req));
    },
    isSignedIn,
    check(req, route) {
      if (!route.public && !isSignedIn(req)) return { status: 401, error: "Not signed in." };
      if (MUTATIONS.has(req.method) && !isJson(req)) return { status: 415, error: "Send JSON (content-type: application/json)." };
      return null;
    },
  };
}

/** The session cookie. Secure only over https: the panel is usually reached over plain http on Tailscale. */
function cookie(value: string, maxAgeSeconds: number, secure: boolean): string {
  return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSeconds}${secure ? "; Secure" : ""}`;
}

function isHttps(req: Request): boolean {
  return new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
}

function isJson(req: Request): boolean {
  return req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}
