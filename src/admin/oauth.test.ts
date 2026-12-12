import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createHash } from "node:crypto";
import { type DiscordLogin, parseConfig } from "../config/index.ts";
import type { Fleet } from "../fleet/host.ts";
import { servePanel } from "../fleet/panel.ts";
import { bus } from "../util/events.ts";
import { createDiscordOAuth, DiscordError, type Fetch, LOGIN_TTL_MS, MAX_PENDING_LOGINS, safeNext } from "./oauth.ts";
import { ROUTES } from "./routes/index.ts";
import { COURTIER, MONARCH, startFixture } from "./test-fixture.ts";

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

// The monarch (named and with an avatar), a courtier (with neither) and a stranger, as Discord knows them.
const QUEEN: DiscordUser = { id: MONARCH, username: "queen", global_name: "The Queen", avatar: "abc123" };
const COLDEN: DiscordUser = { id: COURTIER, username: "colden_", global_name: null, avatar: null };
const ZED: DiscordUser = { id: "300000000000000003", username: "zed", global_name: "Zed", avatar: null };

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

// --- through Herald's routes, with a fake Discord behind them ---

const CALLBACK = "/api/auth/discord/callback";
const OAUTH_COOKIE_CLEARED = "herald_oauth=; HttpOnly; SameSite=Lax; Path=/api/auth/discord; Max-Age=0; Secure";

const running: { stop(): unknown }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) await r.stop();
});

/** The first part of a Set-Cookie value: the cookie as a browser sends it back. */
const sent = (setCookie: string) => setCookie.split(";")[0]!;

/** Herald with Discord login against a fake Discord that knows the monarch, a courtier and a stranger; `logs` is what Herald logs. */
async function start() {
  const discord = fakeDiscord(QUEEN, COLDEN, ZED);
  const f = await startFixture({ discord: CONFIG, fetchDiscord: discord.fetch });
  running.push(f);
  const logs: string[] = [];
  running.push({ stop: bus.on("log", (e) => void logs.push(e.text)) });

  const call = (path: string, init: RequestInit = {}) => fetch(f.admin.url + path, { redirect: "manual", ...init });
  /** A browser following the "Sign in with Discord" link: Herald's redirect to Discord, and the cookie it set. */
  async function begin(next?: string) {
    const res = await call(`/api/auth/discord${next === undefined ? "" : `?next=${encodeURIComponent(next)}`}`);
    const authorizeUrl = res.headers.get("location")!;
    const cookie = sent(res.headers.getSetCookie()[0] ?? "");
    return { res, authorizeUrl, state: new URL(authorizeUrl).searchParams.get("state")!, cookie };
  }
  /** The browser coming back from Discord, where `userId` agreed: Herald's answer. It brings `headers`, by default its cookie. */
  const comeBack = (
    started: { authorizeUrl: string; cookie: string },
    userId: string,
    headers: Record<string, string> = { cookie: started.cookie },
  ) => call(discord.approve(started.authorizeUrl, userId), { headers });
  const session = async (cookie: string) => {
    const res = await call("/api/session", { headers: { cookie } });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { f, discord, logs, call, begin, comeBack, session };
}

const failedWith = (res: Response) => [res.status, res.headers.get("location")];
const loginError = (error: string) => [302, `/login?error=${error}`];

test("the fleet host requires Discord and checks access before issuing a secure session", async () => {
  const discord = fakeDiscord(QUEEN, COLDEN, ZED);
  const fleet = {
    config: { monarchId: MONARCH, admin: { enabled: true, host: "127.0.0.1", port: 0, discord: CONFIG } },
    client: { users: { cache: new Map() } },
    list: async (id: string) => (id === COURTIER ? [{ id: "available" }] : []),
  } as unknown as Fleet;
  const panel = servePanel(fleet, discord.fetch)!;
  running.push({ stop: () => panel.stop(true) });
  const call = (path: string, init?: RequestInit) => fetch(panel.url.origin + path, { redirect: "manual", ...init });
  const login = async (id: string) => {
    const start = await call("/api/auth/discord");
    expect(start.headers.get("cache-control")).toBe("no-store");
    const back = discord.approve(start.headers.get("location")!, id);
    return call(back, { headers: { cookie: sent(start.headers.getSetCookie()[0]!) } });
  };
  const disabled = await call("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  expect(disabled.status).toBe(403);
  expect(disabled.headers.getSetCookie()).toEqual([]);
  const stranger = await login(ZED.id);
  expect(failedWith(stranger)).toEqual(loginError("not-in-court"));
  expect(stranger.headers.getSetCookie()).toEqual([OAUTH_COOKIE_CLEARED]);
  for (const id of [MONARCH, COURTIER]) {
    const back = await login(id);
    expect(failedWith(back)).toEqual([302, "/"]);
    const session = back.headers.getSetCookie()[0]!;
    expect(session).toContain("HttpOnly; SameSite=Strict; Path=/; Max-Age=604800; Secure");
    const headers = { cookie: sent(session), "content-type": "application/json" };
    expect((await call("/api/session", { headers })).status).toBe(200);
    const out = await call("/api/logout", { method: "POST", headers });
    expect(out.headers.get("set-cookie")).toContain("Max-Age=0; Secure");
    expect((await call("/api/session", { headers })).status).toBe(401);
  }
});

test("Discord starts and callbacks have separate per-address limits and recover after a minute", async () => {
  const { call, logs } = await start();
  const now = Date.now();
  try {
    for (const path of ["/api/auth/discord", CALLBACK]) {
      for (let i = 0; i < 15; i++) expect((await call(path)).status).toBe(302);
      const refused = await call(path);
      expect(refused.status).toBe(429);
      expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(refused.headers.getSetCookie()).toEqual([]);
      expect((await call(path, { headers: { "x-forwarded-for": "192.0.2.8" } })).status).toBe(302);
    }
    expect(logs.filter((line) => line.includes("rate limit reached"))).toHaveLength(2);
    setSystemTime(now + 61_000);
    expect((await call("/api/auth/discord")).status).toBe(302);
  } finally {
    setSystemTime();
  }
});

test("Discord starts have a shared limit across addresses, independent of callbacks", async () => {
  const { call, logs } = await start();
  for (let i = 1; i <= 120; i++) {
    const res = await call("/api/auth/discord", { headers: { "x-forwarded-for": "192.0.2." + i } });
    expect(res.status).toBe(302);
  }
  expect((await call("/api/auth/discord")).status).toBe(429);
  expect((await call("/api/auth/discord")).status).toBe(429);
  expect(logs.filter((line) => line.includes("rate limit reached across all clients"))).toHaveLength(1);
  expect((await call(CALLBACK)).status).toBe(302);
});

test("the monarch signs in with Discord: sent there, back with a code, and signed in as who Discord says", async () => {
  const { discord, logs, call, begin, comeBack, session } = await start();
  const started = await begin("/tasks?x=1");
  expect(started.res.status).toBe(302);
  expect(started.res.headers.getSetCookie()).toEqual([
    `herald_oauth=${started.state}; HttpOnly; SameSite=Lax; Path=/api/auth/discord; Max-Age=600; Secure`,
  ]);
  const params = new URL(started.authorizeUrl).searchParams;
  expect(new URL(started.authorizeUrl).origin + new URL(started.authorizeUrl).pathname).toBe("https://discord.com/oauth2/authorize");
  expect([params.get("client_id"), params.get("redirect_uri"), params.get("scope"), params.get("prompt")]).toEqual([
    CONFIG.clientId,
    CONFIG.redirectUri,
    "identify guilds.members.read",
    "none",
  ]);
  expect([params.get("response_type"), params.get("code_challenge_method")]).toEqual(["code", "S256"]);
  expect(started.authorizeUrl).not.toContain(CONFIG.clientSecret);
  expect(new URL(CONFIG.redirectUri).pathname.startsWith("/api/auth/discord")).toBe(true); // the cookie's path reaches the callback

  // Behind `tailscale serve` the request says it was https: the session cookie is Secure.
  const back = await comeBack(started, QUEEN.id, { cookie: started.cookie, "x-forwarded-proto": "https" });
  expect(failedWith(back)).toEqual([302, "/tasks?x=1"]);
  const [sessionCookie, cleared] = back.headers.getSetCookie();
  expect(sessionCookie).toMatch(/^herald_admin=[\w-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800; Secure$/);
  expect(cleared).toBe(OAUTH_COOKIE_CLEARED); // the login's cookie is done with
  expect(back.headers.getSetCookie()).toHaveLength(2);

  expect((await session(sent(sessionCookie!))).body).toEqual({
    authenticated: true,
    user: { id: MONARCH, name: "The Queen", avatar: `https://cdn.discordapp.com/avatars/${MONARCH}/abc123.png`, role: "monarch" },
  });
  const change = await call("/api/code/validate", {
    method: "POST",
    headers: { cookie: sent(sessionCookie!), "content-type": "application/json" },
    body: JSON.stringify({ code: "return 1;" }),
  });
  expect(change.status).toBe(200); // the monarch may change things

  // Discord was asked in order, the PKCE verifier matches the challenge it was given, and the token it gave was revoked at once.
  expect(discord.calls.map((c) => `${c.method} ${c.path}`)).toEqual(["POST /oauth2/token", "GET /users/@me", "POST /oauth2/token/revoke"]);
  expect(sha256(discord.calls[0]!.form.code_verifier!)).toBe(params.get("code_challenge")!);
  const token = discord.calls[1]!.headers.get("authorization")!.replace("Bearer ", "");
  expect(discord.revoked).toEqual([token]);
  expect(logs.join("\n")).toContain("Discord login succeeded for monarch 100000000000000001 from 127.0.0.1");
  expect(logs.join("\n")).not.toMatch(/code-\d|token-\d|the-client-secret/); // none of what Discord gave or was given is logged
});

test("a courtier signs in with Discord, and may look, but not change what's the monarch's alone", async () => {
  const { discord, call, begin, comeBack, session } = await start();
  const back = await comeBack(await begin(), COLDEN.id);
  expect(failedWith(back)).toEqual([302, "/"]);
  const cookie = sent(back.headers.getSetCookie()[0]!);
  expect((await session(cookie)).body).toEqual({
    authenticated: true,
    user: { id: COURTIER, name: "Colden", avatar: null, role: "courtier" }, // named by their court name, as across the panel
  });
  expect((await call("/api/users", { headers: { cookie } })).status).toBe(200);
  const change = await call("/api/settings/model", {
    method: "PUT",
    headers: { cookie, "content-type": "application/json" },
    body: JSON.stringify({ model: "claude-haiku-5-5", effort: "low" }),
  });
  expect(change.status).toBe(403);
  expect(discord.revoked).toHaveLength(1);
});

test("a stranger is sent back to the login page without a session, and their token is revoked all the same", async () => {
  const { discord, logs, begin, comeBack } = await start();
  const back = await comeBack(await begin("/tasks"), ZED.id);
  expect(failedWith(back)).toEqual(loginError("not-in-court"));
  expect(back.headers.getSetCookie()).toEqual([OAUTH_COOKIE_CLEARED]); // no session
  expect(discord.revoked).toHaveLength(1);
  expect(logs.join("\n")).toContain("Discord login refused for 300000000000000003 from 127.0.0.1");
});

test("a login not brought back by the browser that began it, or late or replayed, is refused before Discord is asked", async () => {
  const { discord, call, begin, comeBack } = await start();
  const refused = (res: Response) => {
    expect(res.headers.getSetCookie()).toEqual([OAUTH_COOKIE_CLEARED]);
    return failedWith(res);
  };

  // Another cookie, or none: the state must be the one in this browser's cookie. Either attempt uses the login up.
  const mine = await begin();
  expect(refused(await comeBack(mine, QUEEN.id, { cookie: "herald_oauth=another-browsers" }))).toEqual(loginError("state"));
  expect(refused(await comeBack(mine, QUEEN.id))).toEqual(loginError("state")); // too late for the right cookie
  const noCookie = await begin();
  expect(refused(await comeBack(noCookie, QUEEN.id, {}))).toEqual(loginError("state"));

  // Someone else's login can't be finished with this browser's cookie, and doesn't spoil theirs.
  const [a, b] = [await begin(), await begin()];
  expect(refused(await comeBack(a, QUEEN.id, { cookie: b.cookie }))).toEqual(loginError("state"));
  expect(failedWith(await comeBack(b, QUEEN.id))).toEqual([302, "/"]);

  // Never begun, or no state at all.
  expect(refused(await call(`${CALLBACK}?code=x&state=never-begun`, { headers: { cookie: "herald_oauth=never-begun" } }))).toEqual(
    loginError("state"),
  );
  expect(refused(await call(`${CALLBACK}?code=x`))).toEqual(loginError("state"));

  // Ten minutes is too long.
  const late = await begin();
  const t0 = Date.now();
  try {
    setSystemTime(new Date(t0 + LOGIN_TTL_MS + 1000));
    expect(refused(await comeBack(late, QUEEN.id))).toEqual(loginError("state"));
  } finally {
    setSystemTime();
  }

  // A login that went through can't be run again.
  const once = await begin();
  expect(failedWith(await comeBack(once, QUEEN.id))).toEqual([302, "/"]);
  expect(refused(await comeBack(once, QUEEN.id))).toEqual(loginError("state"));

  // Only the two good logins reached Discord's API.
  expect(discord.calls.filter((c) => c.path === "/oauth2/token")).toHaveLength(2);
});

test("only a page of this site is gone back to after signing in", async () => {
  const { begin, comeBack } = await start();
  const after = async (next?: string) => (await comeBack(await begin(next), QUEEN.id)).headers.get("location");
  expect(await after("/users/123456789012345678?tab=tasks#top")).toBe("/users/123456789012345678?tab=tasks#top");
  expect(await after()).toBe("/");
  for (const unsafe of [
    "//evil.example",
    "/\\evil.example",
    "https://evil.example/",
    "/a\\b",
    "javascript:alert(1)",
    "evil",
    "/\t/evil.example",
  ]) {
    expect([unsafe, await after(unsafe)]).toEqual([unsafe, "/"]);
  }
});

test("when Discord sends the login back with an error, Herald says why and asks Discord nothing", async () => {
  const { discord, logs, call, begin } = await start();
  const returnedWith = async (error: string) => {
    const started = await begin();
    return call(`${CALLBACK}?error=${error}&error_description=Whatever&state=${started.state}`, { headers: { cookie: started.cookie } });
  };
  const declined = await returnedWith("access_denied"); // they pressed Cancel
  expect(failedWith(declined)).toEqual(loginError("denied"));
  expect(declined.headers.getSetCookie()).toEqual([OAUTH_COOKIE_CLEARED]);
  expect(failedWith(await returnedWith("invalid_scope"))).toEqual(loginError("discord"));
  expect(discord.calls).toEqual([]);
  expect(logs.join("\n")).toContain("Discord login failed from 127.0.0.1 (provider error)");
  expect(logs.join("\n")).not.toContain("Whatever");
});

test("when Discord fails partway there is no session, and a token it gave is revoked; a failed revoke is only logged", async () => {
  const noSession = (res: Response) => [...failedWith(res), res.headers.getSetCookie()];

  // The exchange fails (and Discord's answer quotes the code): there's no token to revoke.
  const exchange = await start();
  exchange.discord.failing.token = 400;
  expect(noSession(await exchange.comeBack(await exchange.begin(), QUEEN.id))).toEqual([
    302,
    "/login?error=discord",
    [OAUTH_COOKIE_CLEARED],
  ]);
  expect(exchange.discord.revoked).toEqual([]);
  expect(exchange.logs.join("\n")).toContain("Signing in with Discord failed: Discord answered /oauth2/token with 400 (invalid_grant)");

  // Asking who they are fails: the token the exchange gave is revoked anyway.
  const me = await start();
  me.discord.failing.me = 500;
  expect(noSession(await me.comeBack(await me.begin(), QUEEN.id))).toEqual([302, "/login?error=discord", [OAUTH_COOKIE_CLEARED]]);
  expect(me.discord.revoked).toHaveLength(1);
  expect(me.logs.join("\n")).toContain("Signing in with Discord failed: Discord answered /users/@me with 500");

  // Revoking fails: they're signed in all the same, and it's logged.
  const revoke = await start();
  revoke.discord.failing.revoke = 500;
  const back = await revoke.comeBack(await revoke.begin(), QUEEN.id);
  expect(failedWith(back)).toEqual([302, "/"]);
  expect(back.headers.getSetCookie()[0]).toMatch(/^herald_admin=/);
  expect(revoke.logs.join("\n")).toContain("Couldn't revoke a Discord access token: Discord answered /oauth2/token/revoke with 500");

  // Through all of that, none of what Discord gave or was given reached the log.
  for (const { logs } of [exchange, me, revoke]) expect(logs.join("\n")).not.toMatch(/code-\d|token-\d|the-client-secret|Bad code/);
});

test("the login page can ask which ways in there are, with no session", async () => {
  const { call } = await start();
  const withDiscord = await call("/api/auth/providers");
  expect([withDiscord.status, await withDiscord.json()]).toEqual([200, { discord: true, token: false }]);

  const plain = await startFixture();
  running.push(plain);
  const without = await fetch(`${plain.admin.url}/api/auth/providers`);
  expect([without.status, await without.json()]).toEqual([200, { discord: false, token: true }]);
});

test("the login page can ask who Herald is on Discord, with no session", async () => {
  const f = await startFixture();
  running.push(f);
  const bot = await fetch(`${f.admin.url}/api/bot`);
  expect([bot.status, await bot.json()]).toEqual([200, { name: "Herald", avatar: "https://cdn.example/herald.png" }]);

  f.client.user.avatarURL = () => null; // no picture of its own: the panel shows its mark, not Discord's default
  expect(await (await fetch(`${f.admin.url}/api/bot`)).json()).toEqual({ name: "Herald", avatar: null });

  f.client.user = null; // not logged in to Discord yet
  expect(await (await fetch(`${f.admin.url}/api/bot`)).json()).toEqual({ name: null, avatar: null });
});

test("without Discord login set up, its routes send people back to the login page instead of failing", async () => {
  const f = await startFixture();
  running.push(f);
  for (const path of ["/api/auth/discord", "/api/auth/discord?next=/tasks", CALLBACK, `${CALLBACK}?code=x&state=y`]) {
    const res = await fetch(f.admin.url + path, { redirect: "manual" });
    expect([path, res.status, res.headers.get("location")]).toEqual([path, 302, "/login?error=discord-off"]);
  }
  expect((await f.call("/api/session")).status).toBe(200); // the token login is as it was
});

test("the redirect URI the config gives Discord is the path of a public route", () => {
  const toml = [
    'monarch_id = "123456789012345678"',
    "[admin]",
    "enabled = true",
    'public_url = "https://herald.example.ts.net"',
    "[admin.discord]",
    `client_id = "${CONFIG.clientId}"`,
  ].join("\n");
  const { admin } = parseConfig(toml, { DISCORD_TOKEN: "t", HERALD_ADMIN_TOKEN: "a".repeat(24), DISCORD_CLIENT_SECRET: "s" });
  if (!admin.enabled || !admin.discord) throw new Error("expected Discord login to be set up");

  const path = new URL(admin.discord.redirectUri).pathname;
  const callback = ROUTES.find((r) => r.method === "GET" && r.path === path);
  expect(callback?.access).toBe("public"); // Discord's redirect carries no session
  expect(path).toBe(CALLBACK);
  expect(ROUTES.filter((r) => r.path.startsWith("/api/auth/")).every((r) => r.access === "public")).toBe(true);
});
