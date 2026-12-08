import { expect, setSystemTime, test } from "bun:test";
import { createHash } from "node:crypto";
import type { DiscordLogin } from "../config/index.ts";
import { createDiscordOAuth, DiscordError, type Fetch, LOGIN_TTL_MS, MAX_PENDING_LOGINS, safeNext } from "./oauth.ts";
import { COURTIER, MONARCH } from "./test-fixture.ts";

const CONFIG: DiscordLogin = {
  clientId: "223456789012345678",
  clientSecret: "the-client-secret",
  scopes: ["identify", "guilds.members.read"],
  redirectUri: "https://herald.example.ts.net/api/auth/discord/callback",
};

interface DiscordUser {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
}

// The monarch (named and with an avatar) and a courtier (with neither), as Discord knows them.
const QUEEN: DiscordUser = { id: MONARCH, username: "queen", global_name: "The Queen", avatar: "abc123" };
const COLDEN: DiscordUser = { id: COURTIER, username: "colden_", global_name: null, avatar: null };

/** One call Herald made to Discord. */
interface Call {
  method: string;
  /** What follows /api/v10. */
  path: string;
  headers: Headers;
  form: Record<string, string>;
  signal: AbortSignal | null | undefined;
}

/**
 * A stand-in for Discord that keeps every call it gets. `approve` is the person agreeing at Discord; the rest of the flow is
 * checked as Discord checks it: the client's id and secret, the redirect URI, and the PKCE verifier against the challenge.
 */
function fakeDiscord(...users: DiscordUser[]) {
  const calls: Call[] = [];
  const revoked: string[] = [];
  /** Endpoints made to fail, with the status they answer. */
  const failing: Partial<Record<"token" | "me" | "revoke", number>> = {};
  const codes = new Map<string, { user: DiscordUser; challenge: string; redirectUri: string }>();
  const tokens = new Map<string, DiscordUser>();
  let issued = 0;

  const fetch: Fetch = async (url, init) => {
    const path = new URL(url).pathname.replace("/api/v10", "");
    const headers = new Headers(init?.headers);
    const form = init?.body instanceof URLSearchParams ? Object.fromEntries(init.body) : {};
    calls.push({ method: init?.method ?? "GET", path, headers, form, signal: init?.signal });
    const asClient = form.client_id === CONFIG.clientId && form.client_secret === CONFIG.clientSecret;

    if (path === "/oauth2/token") {
      if (failing.token)
        return Response.json({ error: "invalid_grant", error_description: `Bad code ${form.code}` }, { status: failing.token });
      const grant = codes.get(form.code ?? "");
      const challenge = createHash("sha256")
        .update(form.code_verifier ?? "")
        .digest("base64url");
      if (
        !grant ||
        !asClient ||
        form.grant_type !== "authorization_code" ||
        grant.redirectUri !== form.redirect_uri ||
        grant.challenge !== challenge
      ) {
        return Response.json({ error: "invalid_grant" }, { status: 400 });
      }
      codes.delete(form.code!);
      const token = `token-${++issued}`;
      tokens.set(token, grant.user);
      return Response.json({ token_type: "Bearer", access_token: token, expires_in: 604800, refresh_token: "refresh", scope: "identify" });
    }
    if (path === "/users/@me") {
      if (failing.me) return Response.json({ message: "Internal error" }, { status: failing.me });
      const user = tokens.get(headers.get("authorization")?.replace("Bearer ", "") ?? "");
      return user ? Response.json(user) : Response.json({ message: "401: Unauthorized" }, { status: 401 });
    }
    if (path === "/oauth2/token/revoke") {
      if (failing.revoke) return Response.json({}, { status: failing.revoke });
      if (!asClient) return Response.json({ error: "invalid_client" }, { status: 401 });
      tokens.delete(form.token!);
      revoked.push(form.token!);
      return Response.json({});
    }
    return Response.json({ message: "404: Not Found" }, { status: 404 });
  };

  /** What happens at Discord when `userId` agrees at `authorizeUrl`: the page on Herald their browser is sent back to. */
  function approve(authorizeUrl: string, userId: string): string {
    const params = new URL(authorizeUrl).searchParams;
    const back = new URL(params.get("redirect_uri")!);
    const code = `code-${++issued}`;
    codes.set(code, { user: users.find((u) => u.id === userId)!, challenge: params.get("code_challenge")!, redirectUri: back.href });
    back.search = new URLSearchParams({ code, state: params.get("state")! }).toString();
    return back.pathname + back.search;
  }

  return { fetch, calls, revoked, failing, approve };
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");

test("the authorize URL has the configured scopes and redirect, a PKCE challenge, and no consent screen for returning users", () => {
  const oauth = createDiscordOAuth(CONFIG, fakeDiscord().fetch);
  const { url, state } = oauth.begin("/tasks");
  const parsed = new URL(url);
  expect(parsed.origin + parsed.pathname).toBe("https://discord.com/oauth2/authorize");
  expect(Object.fromEntries(parsed.searchParams)).toEqual({
    client_id: CONFIG.clientId,
    redirect_uri: CONFIG.redirectUri,
    response_type: "code",
    scope: "identify guilds.members.read",
    state,
    code_challenge: expect.stringMatching(/^[\w-]{43}$/),
    code_challenge_method: "S256",
    prompt: "none",
  });
  expect(url).not.toContain(CONFIG.clientSecret);

  // The challenge is the SHA-256 of the verifier kept for the exchange, and every login has its own.
  const login = oauth.take(state)!;
  expect(login.verifier).toMatch(/^[\w-]{43}$/);
  expect(sha256(login.verifier)).toBe(parsed.searchParams.get("code_challenge")!);
  const other = new URL(oauth.begin("/").url).searchParams;
  expect([other.get("state"), other.get("code_challenge")]).not.toContain(state);
  expect(other.get("code_challenge")).not.toBe(parsed.searchParams.get("code_challenge"));
});

test("a login can be taken once, within ten minutes, and only so many wait at a time", () => {
  const oauth = createDiscordOAuth(CONFIG, fakeDiscord().fetch);
  const first = oauth.begin("/tasks");
  expect(oauth.take(first.state)).toEqual({ verifier: expect.any(String), next: "/tasks" });
  expect(oauth.take(first.state)).toBeNull(); // taking it forgot it
  expect(oauth.take("never began")).toBeNull();

  const t0 = Date.now();
  try {
    const [soon, late] = [oauth.begin("/").state, oauth.begin("/").state];
    setSystemTime(new Date(t0 + LOGIN_TTL_MS - 1000));
    expect(oauth.take(soon)).not.toBeNull();
    setSystemTime(new Date(t0 + LOGIN_TTL_MS + 1000));
    expect(oauth.take(late)).toBeNull(); // ran out
  } finally {
    setSystemTime();
  }

  const states = Array.from({ length: MAX_PENDING_LOGINS + 1 }, () => oauth.begin("/").state);
  expect(new Set(states).size).toBe(states.length);
  expect(oauth.take(states[0]!)).toBeNull(); // the oldest made room
  expect(oauth.take(states[1]!)).not.toBeNull();
  expect(oauth.take(states.at(-1)!)).not.toBeNull();
});

test("only a page of this site is gone back to", () => {
  for (const ok of ["/", "/tasks", "/tasks/t1?x=1#top", "/users/123456789012345678"]) expect([ok, safeNext(ok)]).toEqual([ok, ok]);
  const unsafe = [
    undefined,
    "",
    "tasks",
    "//evil.com",
    "/\\evil.com",
    "/a\\b",
    "https://evil.com",
    "javascript:alert(1)",
    "/\t/evil.com",
    "/\n/evil.com",
    "/ a",
    "/é",
  ];
  for (const bad of unsafe) expect([bad, safeNext(bad)]).toEqual([bad, "/"]);
  const oauth = createDiscordOAuth(CONFIG, fakeDiscord().fetch);
  expect(oauth.take(oauth.begin("//evil.com").state)?.next).toBe("/");
});

test("the code is traded for a token with the secret and PKCE verifier; the token names the person, and is revoked", async () => {
  const discord = fakeDiscord(QUEEN, COLDEN);
  const oauth = createDiscordOAuth(CONFIG, discord.fetch);
  const signIn = async (user: DiscordUser) => {
    const { url, state } = oauth.begin("/");
    const code = new URL(discord.approve(url, user.id), "https://herald.example.ts.net").searchParams.get("code")!;
    return { token: await oauth.exchange(code, oauth.take(state)!.verifier), code };
  };

  const { token, code } = await signIn(QUEEN);
  const exchange = discord.calls[0]!;
  expect([exchange.method, exchange.path]).toEqual(["POST", "/oauth2/token"]);
  expect(exchange.form).toEqual({
    grant_type: "authorization_code",
    code,
    redirect_uri: CONFIG.redirectUri,
    code_verifier: expect.stringMatching(/^[\w-]{43}$/),
    client_id: CONFIG.clientId,
    client_secret: CONFIG.clientSecret,
  });

  expect(await oauth.me(token)).toEqual({
    id: QUEEN.id,
    name: "The Queen",
    avatar: `https://cdn.discordapp.com/avatars/${QUEEN.id}/abc123.png`,
  });
  expect(discord.calls.at(-1)!.headers.get("authorization")).toBe(`Bearer ${token}`);
  const colden = await oauth.me((await signIn(COLDEN)).token); // no display name, no avatar
  expect(colden).toEqual({ id: COLDEN.id, name: "colden_", avatar: null });

  await oauth.revoke(token);
  const revoke = discord.calls.at(-1)!;
  expect([revoke.method, revoke.path]).toEqual(["POST", "/oauth2/token/revoke"]);
  expect(revoke.form).toEqual({ token, token_type_hint: "access_token", client_id: CONFIG.clientId, client_secret: CONFIG.clientSecret });
  expect(discord.revoked).toEqual([token]);
  await expect(oauth.me(token)).rejects.toThrow("Discord answered /users/@me with 401"); // it no longer works

  expect(discord.calls.every((c) => c.signal instanceof AbortSignal)).toBe(true); // each call has its time limit
  await expect(oauth.exchange(code, "the wrong verifier")).rejects.toThrow("Discord answered /oauth2/token with 400 (invalid_grant)");
});

test("a Discord that fails, hangs or babbles becomes a plain error that names the call, never what was sent", async () => {
  const discord = fakeDiscord(QUEEN);
  const oauth = createDiscordOAuth(CONFIG, discord.fetch);
  discord.failing.token = 400; // its answer even quotes the code back
  const failed = await oauth.exchange("the-code", "the-verifier").catch((err: Error) => err);
  expect(failed).toBeInstanceOf(DiscordError);
  expect((failed as Error).message).toBe("Discord answered /oauth2/token with 400 (invalid_grant)");
  discord.failing.me = 500;
  expect(await oauth.me("the-token").catch((err: Error) => err.message)).toBe("Discord answered /users/@me with 500");
  for (const sent of ["the-code", "the-verifier", "the-token", CONFIG.clientSecret]) expect((failed as Error).message).not.toContain(sent);

  const hang: Fetch = (_url, init) =>
    new Promise((_, reject) => init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason)));
  await expect(createDiscordOAuth(CONFIG, hang, 20).me("t")).rejects.toThrow("Discord didn't answer /users/@me");
  const unreachable: Fetch = async () =>
    Promise.reject(new TypeError(`connection to https://discord.com refused for ${CONFIG.clientSecret}`));
  await expect(createDiscordOAuth(CONFIG, unreachable).revoke("t")).rejects.toThrow(/^Discord didn't answer \/oauth2\/token\/revoke$/);

  for (const body of [() => Response.json({ nope: true }), () => new Response("<html>not json</html>")]) {
    await expect(createDiscordOAuth(CONFIG, async () => body()).exchange("c", "v")).rejects.toThrow("wasn't what Herald expected");
  }
  await expect(createDiscordOAuth(CONFIG, async () => new Response("Bad gateway", { status: 502 })).me("t")).rejects.toThrow(
    /^Discord answered \/users\/@me with 502$/,
  );
});
