import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { DISCORD_CALLBACK_PATH } from "../../config/index.ts";
import { errorMessage } from "../../util/errors.ts";
import { logger } from "../../util/log.ts";
import type { BotResponse, LoggedOut, LoginError, LoginRequest, ProvidersResponse, SessionResponse, SessionUser } from "../api.ts";
import { clientAddress, cookieOf, type Identity, setCookie } from "../auth.ts";
import { type DiscordOAuth, LOGIN_TTL_MS } from "../oauth.ts";
import { apiError, json, redirect, route, takes } from "../registry.ts";
import { nameOf } from "../views.ts";

const log = logger("admin");

const signedIn = (user: SessionUser): SessionResponse => ({ authenticated: true, user });

/**
 * What someone is called: as the panel names them where there's a server's database (`discordName` being what Discord
 * called them at sign-in), else (on the host, which serves every server) as Discord's cache does, else `discordName`.
 */
function nameHere(herald: Herald, id: string, discordName?: string): string | null {
  if (herald.store) return discordName === undefined ? nameOf(herald, id) : nameOf(herald, id, undefined, discordName);
  const cached = herald.client.users.cache.get(id);
  return cached?.globalName ?? cached?.username ?? discordName ?? null;
}

/** Someone as a token login shows them: a token comes with no Discord profile, so there's no avatar. */
const tokenIdentity = (herald: Herald, id: string, fallback: string): Identity => ({
  id,
  name: nameHere(herald, id) ?? fallback,
  avatar: null,
});

const OAUTH_COOKIE = "herald_oauth";
/** The Discord login's cookie goes to its routes and nowhere else. */
const OAUTH_PATH = "/api/auth/discord";

/**
 * The cookie that ties a Discord login to the browser that began it. Lax, because Discord sends the browser back with a
 * cross-site navigation, which Strict wouldn't get it on; always Secure, as the way back only works over https.
 */
const oauthCookie = (state: string, maxAge: number) =>
  setCookie(OAUTH_COOKIE, state, { maxAge, sameSite: "Lax", path: OAUTH_PATH, secure: true });

/** Back to the login page saying why, with the Discord login's cookie cleared: where every Discord login that fails ends up. */
const loginFailed = (error: LoginError) => redirect(`/login?error=${error}`, [oauthCookie("", 0)]);

/**
 * Who `code` signs in as. The access token is revoked as soon as Discord has said whose it is, whether or not it did, so
 * nothing later can leave it live; a revoke that fails is only logged. Null (logged) if Discord won't say.
 */
async function discordUser(oauth: DiscordOAuth, code: string, verifier: string): Promise<Identity | null> {
  try {
    const token = await oauth.exchange(code, verifier);
    try {
      return await oauth.me(token);
    } finally {
      await oauth.revoke(token).catch((err) => log.warn(`Couldn't revoke a Discord access token: ${errorMessage(err)}`));
    }
  } catch (err) {
    log.warn(`Signing in with Discord failed: ${errorMessage(err)}`);
    return null;
  }
}

/** Text from a request, fit for one log line: printable ASCII only, and at most `max` characters. */
const loggable = (text: string, max: number) => text.replace(/[^\x20-\x7e]/g, "?").slice(0, max);

/** Discord's explanation of an error it sent back (say, which scope it refused), as a log line's ending. */
const describe = (description: string | undefined) => (description ? `: ${loggable(description, 200)}` : "");

/** Signing in and out of the panel, with the token or with Discord. */
export const sessionRoutes = [
  route({
    method: "POST",
    path: "/api/login",
    access: "public",
    body: takes<LoginRequest>()(z.object({ token: z.string() })),
    run: ({ auth, herald, req, server, body }) => {
      const result = auth.login(body.token, clientAddress(req, server));
      if (result.ok && result.as === "monarch") {
        const monarch = tokenIdentity(herald, herald.monarchId, "the monarch");
        return json(signedIn({ ...monarch, role: "monarch" }), 200, { "set-cookie": auth.signIn(monarch, req) });
      }
      if (result.ok) {
        // Only ever a courtier: if admin.courtier_login names the monarch or someone dismissed, it signs no one in.
        if (auth.roleOf(result.userId) !== "courtier") {
          return apiError("The courtier token's user (admin.courtier_login) isn't in the court.", 403);
        }
        const courtier = tokenIdentity(herald, result.userId, "a courtier");
        return json(signedIn({ ...courtier, role: "courtier" }), 200, { "set-cookie": auth.signIn(courtier, req) });
      }
      if (result.retryAfterSeconds === undefined) return apiError("Wrong token.", 401);
      const wait = String(result.retryAfterSeconds);
      return apiError(`Too many failed logins; try again in ${wait}s.`, 429, {}, { "retry-after": wait });
    },
  }),
  route({
    method: "POST",
    path: "/api/logout",
    access: "court", // anyone signed in may sign out, though it's a POST
    run: ({ auth, req }) => json({ ok: true } satisfies LoggedOut, 200, { "set-cookie": auth.logout(req) }),
  }),
  /** Lets the panel ask who it's signed in as (without a session, it's a 401 like every route). */
  // Named as the rest of the panel names them (a courtier by their court name), whatever Discord called them at sign-in.
  route({
    method: "GET",
    path: "/api/session",
    run: ({ herald, user }) => signedIn({ ...user, name: nameHere(herald, user.id, user.name) ?? user.name }),
  }),
  /** Which other ways to sign in there are, so the login page knows what to offer. */
  route({
    method: "GET",
    path: "/api/auth/providers",
    access: "public",
    run: ({ oauth }): ProvidersResponse => ({ discord: !!oauth }),
  }),
  /** Herald's own name and picture, for the brand beside every page and on the login page (Discord shows them to anyone). */
  route({
    method: "GET",
    path: "/api/bot",
    access: "public",
    run: ({ herald }): BotResponse => {
      const me = herald.client.user;
      // avatarURL, not displayAvatarURL: a bot without a picture of its own shows Herald's mark, not Discord's default.
      return { name: me?.displayName ?? null, avatar: me?.avatarURL({ size: 128 }) ?? null };
    },
  }),
  // The two Discord routes are reached by the browser itself (a link, then Discord's redirect), so they answer with
  // redirects to the login page, not JSON.
  route({
    method: "GET",
    path: OAUTH_PATH,
    access: "public",
    query: z.object({ next: z.string().optional() }),
    run: ({ oauth, query }) => {
      if (!oauth) return loginFailed("discord-off");
      const { url, state } = oauth.begin(query.next);
      return redirect(url, [oauthCookie(state, LOGIN_TTL_MS / 1000)]);
    },
  }),
  route({
    method: "GET",
    path: DISCORD_CALLBACK_PATH,
    access: "public",
    query: z.object({
      code: z.string().optional(),
      state: z.string().optional(),
      error: z.string().optional(),
      error_description: z.string().optional(),
    }),
    run: async ({ auth, oauth, req, query }) => {
      if (!oauth) return loginFailed("discord-off");
      // Taken whatever else is wrong with the request, so a state can't be tried twice.
      const login = query.state ? oauth.take(query.state) : null;
      if (!login || cookieOf(req, OAUTH_COOKIE) !== query.state) {
        log.warn("A Discord login came back that this browser didn't begin, or that ran out");
        return loginFailed("state");
      }
      if (query.error) {
        log.warn(`Discord sent a login back with the error "${loggable(query.error, 40)}"${describe(query.error_description)}`);
        return loginFailed(query.error === "access_denied" ? "denied" : "discord");
      }
      const user = query.code ? await discordUser(oauth, query.code, login.verifier) : null;
      if (!user) return loginFailed("discord");
      const role = auth.roleOf(user.id);
      if (!role) {
        log.warn(`${user.name} (${user.id}) tried to sign in with Discord, but isn't in the court`);
        return loginFailed("not-in-court");
      }
      log.info(`${user.name} (${user.id}) signed in with Discord as the ${role}`);
      return redirect(login.next, [auth.signIn(user, req), oauthCookie("", 0)]);
    },
  }),
];
