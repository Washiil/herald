import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { CourtierLogin } from "../config/index.ts";
import { DAY_MS } from "../util/time.ts";
import type { SessionUser } from "./api.ts";

const COOKIE = "herald_admin";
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

/** Whose token was given: the monarch's, or the courtier login's (with who it signs in as). */
export type TokenOwner = { as: "monarch" } | { as: "courtier"; userId: string };

export type LoginResult = ({ ok: true } & TokenOwner) | { ok: false; retryAfterSeconds?: number };

/** Who may call a route: anyone ("public"), any court member ("court": the monarch or a courtier) or the monarch alone. */
export type Access = "public" | "court" | "monarch";

/** What a route needs when it doesn't say: reading is for the court, and changing anything is the monarch's alone. */
const defaultAccess = (method: string): Access => (MUTATIONS.has(method) ? "monarch" : "court");

/** Who a session is for. Their role isn't part of it: it's looked up on every request. */
export type Identity = Omit<SessionUser, "role">;

/** Why a request may not reach a route. */
export interface Refusal {
  status: 401 | 403 | 415;
  error: string;
}

/** What `check` decides: who is asking (null on a public route) if the request may reach the route, else why not. */
export type Checked = { ok: true; user: SessionUser | null } | ({ ok: false } & Refusal);

export interface AuthOptions {
  forwarded?: (req: Request) => SessionUser | null;
  /** HERALD_ADMIN_TOKEN, the token login's password. It lives in createAuth's closure and nowhere else. */
  token?: string;
  /** Fleet membership is checked before issuing a session, then again for each guild request. */
  maySignIn?: (id: string) => Promise<boolean>;
  /** A second token that signs in as one courtier (admin.courtier_login), if set up. Kept in the closure as the first is. */
  courtier?: CourtierLogin;
  /** A user's role in the court right now, or null if they have none (never had one, or were dismissed). Asked on every request. */
  roleOf(userId: string): SessionUser["role"] | null;
}

/** The admin panel's sessions. */
export interface Auth {
  /**
   * Checks a token login attempt from `address`: whose token it is, or how long that address must wait. It starts no
   * session: `signIn` does. Both tokens share one count of failures.
   */
  login(token: string, address: string): LoginResult;
  /** Starts a session for `user`, which is how every way of logging in ends; returns the Set-Cookie value. */
  signIn(user: Identity, req: Request): string;
  /** Ends the request's session; returns the Set-Cookie value that clears it. */
  logout(req: Request): string;
  loginRole(userId: string): Promise<SessionUser["role"] | null>;
  readonly tokenEnabled: boolean;
  /** Who the request's session is, with the role they have now; null without a live session, or once they have no role (which ends it). */
  sessionUser(req: Request): SessionUser | null;
  /** Whether `req` may reach `route`, going by its access (or the default for its method): who is asking, or why not. */
  check(req: Request, route: { method: string; access?: Access }): Checked;
}

interface Session {
  expires: number;
  userId: string;
  name: string;
  avatar: string | null;
}

interface Failures {
  count: number;
  lastAt: number;
}

/** How long an address must wait after its latest failure, once it has had `count`. */
const lockout = (count: number) => (count < FREE_FAILURES ? 0 : Math.min(MAX_LOCKOUT_MS, FIRST_LOCKOUT_MS * 2 ** (count - FREE_FAILURES)));

const digest = (text: string) => createHash("sha256").update(text).digest();

export function createAuth({ token, courtier, roleOf, forwarded, maySignIn }: AuthOptions): Auth {
  // Comparing digests keeps timingSafeEqual's lengths equal.
  const expected = token ? digest(token) : null;
  const courtierExpected = expected && courtier && digest(courtier.token);

  /** Whose token `given` is, if anyone's. Both are always compared, so the time taken doesn't say which was close. */
  function ownerOf(given: string): TokenOwner | null {
    const hash = digest(given);
    const isMonarch = !!expected && timingSafeEqual(hash, expected);
    const isCourtier = !!courtierExpected && timingSafeEqual(hash, courtierExpected);
    if (isMonarch) return { as: "monarch" };
    if (isCourtier && courtier) return { as: "courtier", userId: courtier.userId };
    return null;
  }
  /** Session id → who it's for and when it expires. Expired ones are dropped when looked up, and at each sign-in. */
  const sessions = new Map<string, Session>();
  /** Address → its recent failed logins, oldest address first. */
  const failures = new Map<string, Failures>();

  const sessionOf = (req: Request) => cookieOf(req, COOKIE);

  function sessionUser(req: Request): SessionUser | null {
    if (forwarded) return forwarded(req);
    const id = sessionOf(req);
    const session = id ? sessions.get(id) : undefined;
    if (!id || !session) return null;
    const role = session.expires > Date.now() ? roleOf(session.userId) : null;
    if (!role) {
      sessions.delete(id);
      return null;
    }
    return { id: session.userId, name: session.name, avatar: session.avatar, role };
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

  return {
    login(given, address) {
      const now = Date.now();
      const f = failuresOf(address, now);
      const lockedUntil = f ? f.lastAt + lockout(f.count) : 0;
      if (lockedUntil > now) return { ok: false, retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) };
      const owner = ownerOf(given);
      if (!owner) {
        recordFailure(address, now);
        return { ok: false };
      }
      failures.delete(address);
      return { ok: true, ...owner };
    },
    signIn(user, req) {
      const now = Date.now();
      for (const [id, session] of sessions) if (session.expires <= now) sessions.delete(id);
      const id = randomBytes(32).toString("base64url");
      sessions.set(id, { expires: now + SESSION_TTL_MS, userId: user.id, name: user.name, avatar: user.avatar });
      return sessionCookie(id, SESSION_TTL_MS / 1000, !expected || isHttps(req));
    },
    logout(req) {
      const id = sessionOf(req);
      if (id) sessions.delete(id);
      return sessionCookie("", 0, !expected || isHttps(req));
    },
    tokenEnabled: !!expected,
    async loginRole(id) {
      const role = roleOf(id);
      if (role === "courtier" && maySignIn && !(await maySignIn(id))) return null;
      return role;
    },
    sessionUser,
    check(req, route) {
      const access = route.access ?? defaultAccess(route.method);
      const user = access === "public" ? null : sessionUser(req);
      if (access !== "public" && !user) return refuse(401, "Not signed in.");
      if (access === "monarch" && user?.role !== "monarch") return refuse(403, "Only the monarch may do that.");
      if (MUTATIONS.has(req.method) && !isJson(req)) return refuse(415, "Send JSON (content-type: application/json).");
      return { ok: true, user };
    },
  };
}

const refuse = (status: Refusal["status"], error: string): Checked => ({ ok: false, status, error });

/** The value of the request's cookie called `name`, if it sent one. */
export function cookieOf(req: Request, name: string): string | null {
  for (const pair of (req.headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = pair.trim().split("=");
    if (key === name) return value.join("=") || null;
  }
  return null;
}

export interface CookieOptions {
  maxAge: number;
  sameSite: "Strict" | "Lax";
  path: string;
  secure: boolean;
}

/** A Set-Cookie value. Every cookie here is HttpOnly. */
export function setCookie(name: string, value: string, { maxAge, sameSite, path, secure }: CookieOptions): string {
  return `${name}=${value}; HttpOnly; SameSite=${sameSite}; Path=${path}; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

/** The session cookie. Discord sessions always require HTTPS, including behind an HTTP proxy. */
const sessionCookie = (value: string, maxAge: number, secure: boolean) =>
  setCookie(COOKIE, value, { maxAge, sameSite: "Strict", path: "/", secure });

function isHttps(req: Request): boolean {
  return new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";
}

/** Whether `address` is this machine's own: where a reverse proxy on it, like `tailscale serve`, connects from. */
const isLoopback = (address: string) => address === "::1" || /^(::ffff:)?127\./i.test(address);

/**
 * The address a request came from, as the login lockout counts it. Behind a proxy on this machine every peer is
 * loopback, so then it's the address the proxy put last in X-Forwarded-For (earlier entries are whatever the client
 * sent, and a proxy that appends leaves them there). From any other peer the header is ignored, so nobody can name their own.
 */
export function clientAddress(req: Request, server: { requestIP(req: Request): { address: string } | null }): string {
  const peer = server.requestIP(req)?.address ?? "unknown";
  if (!isLoopback(peer)) return peer;
  const last = req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return last && isIP(last) ? last : peer;
}

function isJson(req: Request): boolean {
  return req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() === "application/json";
}
