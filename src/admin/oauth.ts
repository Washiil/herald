import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { DiscordLogin } from "../config/index.ts";
import type { Identity } from "./auth.ts";

const API = "https://discord.com/api/v10";
const AUTHORIZE_URL = "https://discord.com/oauth2/authorize";
/** How long someone has to come back from Discord after being sent there. */
export const LOGIN_TTL_MS = 10 * 60_000;
/** How many logins may be waiting for their return; past this the oldest are forgotten, so the map stays small. */
export const MAX_PENDING_LOGINS = 1000;
/** How long Discord has to answer each call. */
const DISCORD_TIMEOUT_MS = 10_000;

/** `fetch`, as far as Discord's API needs it. Tests pass a fake. */
export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** Discord didn't give what a login needs. The message names the call and the status, never what was sent. */
export class DiscordError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DiscordError";
  }
}

const tokenAnswer = z.object({ access_token: z.string().min(1) });
const userAnswer = z.object({
  id: z.string().min(1),
  username: z.string(),
  global_name: z.string().nullish(),
  avatar: z.string().nullish(),
});

/**
 * `next` if it names a page of this site ("/tasks/t1?x=1"), else "/". A second slash or a backslash up front makes
 * another site, and a browser reads whitespace and control characters in a URL as either, so only printable ASCII passes.
 */
export function safeNext(next: string | undefined): string {
  return next && /^\/(?![/\\])[\x21-\x5b\x5d-\x7e]*$/.test(next) ? next : "/";
}

/**
 * Signing in with Discord: the OAuth2 authorization code flow, with PKCE. Nothing it's given is logged or kept; the
 * access token lives only as long as the login that fetched it.
 */
export interface DiscordOAuth {
  /**
   * Starts a login that ends at `next` (which must name a page of this site, else it's "/"): Discord's authorize URL, and
   * the state the same browser must bring back.
   */
  begin(next: string | undefined): { url: string; state: string };
  /** The login begun with `state`, once: taking it forgets it, whatever else turns out wrong. Null if there's none or it ran out. */
  take(state: string): { verifier: string; next: string } | null;
  /** Discord's authorize URL: the configured client, scopes and redirect URI, this PKCE challenge, and no consent for a returning user. */
  authorizeUrl(state: string, challenge: string): string;
  /** Trades the code Discord sent back for an access token. */
  exchange(code: string, verifier: string): Promise<string>;
  /** Who the access token belongs to. */
  me(token: string): Promise<Identity>;
  /** Ends the access token's access. */
  revoke(token: string): Promise<void>;
}

interface Pending {
  verifier: string;
  next: string;
  expires: number;
}

const random = () => randomBytes(32).toString("base64url");

/** `fetchImpl` and `timeoutMs` are for tests to change. */
export function createDiscordOAuth(
  { clientId, clientSecret, scopes, redirectUri }: DiscordLogin,
  fetchImpl: Fetch = fetch,
  timeoutMs = DISCORD_TIMEOUT_MS,
): DiscordOAuth {
  /** State → the login it began, oldest first: they all last as long, so that's also the order they run out in. */
  const pending = new Map<string, Pending>();

  /** One call to Discord, within a time limit. Anything but a 2xx is a DiscordError. */
  async function call(path: string, init: RequestInit): Promise<Response> {
    let res: Response;
    try {
      res = await fetchImpl(API + path, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch {
      throw new DiscordError(`Discord didn't answer ${path}`);
    }
    if (res.ok) return res;
    throw new DiscordError(`Discord answered ${path} with ${res.status}${await reasonOf(res)}`);
  }

  /** Discord's short name for a failure ("invalid_grant"), if it gave one. The rest of its answer isn't kept: it may echo what was sent. */
  async function reasonOf(res: Response): Promise<string> {
    const body = (await res.json().catch(() => null)) as { error?: unknown } | null;
    return typeof body?.error === "string" && /^[a-z_]{1,40}$/.test(body.error) ? ` (${body.error})` : "";
  }

  async function answer<T>(res: Response, schema: z.ZodType<T>, path: string): Promise<T> {
    const parsed = schema.safeParse(await res.json().catch(() => null));
    if (!parsed.success) throw new DiscordError(`Discord's answer from ${path} wasn't what Herald expected`);
    return parsed.data;
  }

  const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", body: new URLSearchParams(fields) });

  function authorizeUrl(state: string, challenge: string): string {
    const url = new URL(AUTHORIZE_URL);
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes.join(" "),
      state,
      code_challenge: challenge,
      code_challenge_method: "S256",
      prompt: "none",
    }).toString();
    return url.href;
  }

  return {
    begin(next) {
      const now = Date.now();
      for (const [state, login] of pending) {
        if (login.expires > now) break;
        pending.delete(state);
      }
      const state = random();
      const verifier = random();
      pending.set(state, { verifier, next: safeNext(next), expires: now + LOGIN_TTL_MS });
      if (pending.size > MAX_PENDING_LOGINS) pending.delete(pending.keys().next().value!);
      return { url: authorizeUrl(state, createHash("sha256").update(verifier).digest("base64url")), state };
    },
    take(state) {
      const login = pending.get(state);
      if (!login) return null;
      pending.delete(state);
      return login.expires > Date.now() ? { verifier: login.verifier, next: login.next } : null;
    },
    authorizeUrl,
    async exchange(code, verifier) {
      const fields = {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: verifier,
        client_id: clientId,
        client_secret: clientSecret,
      };
      const res = await call("/oauth2/token", form(fields));
      return (await answer(res, tokenAnswer, "/oauth2/token")).access_token;
    },
    async me(token) {
      const res = await call("/users/@me", { headers: { authorization: `Bearer ${token}` } });
      const user = await answer(res, userAnswer, "/users/@me");
      const avatar = user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png` : null;
      return { id: user.id, name: user.global_name || user.username, avatar };
    },
    async revoke(token) {
      await call(
        "/oauth2/token/revoke",
        form({ token, token_type_hint: "access_token", client_id: clientId, client_secret: clientSecret }),
      );
    },
  };
}
