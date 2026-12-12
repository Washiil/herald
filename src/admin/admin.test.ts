import { afterAll, afterEach, expect, jest, setSystemTime, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliCompressSync, brotliDecompressSync } from "node:zlib";
import type { z } from "zod";
import { bus } from "../util/events.ts";
import { DAY_MS } from "../util/time.ts";
import type { AdminEvent, SessionResponse } from "./api.ts";
import { clientAddress, createAuth } from "./auth.ts";
import { createEventHub, HEARTBEAT_MS } from "./events.ts";
import type { ApiRoute } from "./registry.ts";
import { ROUTES } from "./routes/index.ts";
import { startAdmin } from "./server.ts";
import { pickEncoding } from "./static.ts";
import { COURTIER, fixtureHerald, MONARCH, startFixture, TOKEN } from "./test-fixture.ts";

const JSON_HEADERS = { "content-type": "application/json" };
/** What the token login says: the monarch, named as Herald's Discord cache knows them. */
const MONARCH_SESSION: SessionResponse = { authenticated: true, user: { id: MONARCH, name: "queen", avatar: null, role: "monarch" } };

// A built panel, with a secret beside it that must never be served.
const dir = mkdtempSync(join(tmpdir(), "herald-admin-"));
const build = join(dir, "build");
mkdirSync(join(build, "_app"), { recursive: true });
writeFileSync(join(build, "index.html"), "<!doctype html>panel");
writeFileSync(join(build, "_app", "app.js"), "console.log('app')");
// A hashed asset the build compressed, as build-if-stale.ts does.
const ASSET = `console.log(${JSON.stringify("x".repeat(2000))});`;
mkdirSync(join(build, "_app", "immutable"), { recursive: true });
writeFileSync(join(build, "_app", "immutable", "start.abc123.js"), ASSET);
writeFileSync(join(build, "_app", "immutable", "start.abc123.js.gz"), Bun.gzipSync(ASSET));
writeFileSync(join(build, "_app", "immutable", "start.abc123.js.br"), brotliCompressSync(ASSET));
writeFileSync(join(dir, "secret.txt"), "do not serve");
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A Herald on an empty database: these tests reach who is in the court and the monarch, not the data routes (see routes.test.ts). */
const { herald } = fixtureHerald();

const running: { stop(): unknown }[] = [];
afterEach(async () => {
  for (const r of running.splice(0)) await r.stop();
});

/** The courtier login's token, in the tests that turn it on. */
const COURTIER_TOKEN = "a-long-enough-courtier-token-for-tests";

function start(staticDir = build, courtierLogin?: { token: string; userId: string }) {
  const admin = startAdmin(herald, { host: "127.0.0.1", port: 0, token: TOKEN, courtierLogin, staticDir, dbPath: ":memory:" });
  running.push(admin);
  const call = (path: string, init: RequestInit = {}) => fetch(admin.url + path, init);
  const post = (path: string, body: unknown, cookie = "") =>
    call(path, { method: "POST", headers: { ...JSON_HEADERS, cookie }, body: JSON.stringify(body) });
  const login = async () => (await post("/api/login", { token: TOKEN })).headers.get("set-cookie")!.split(";")[0]!;
  return { admin, call, post, login };
}

test("the API needs a session: log in with the token, use the cookie, log out", async () => {
  const { call, post } = start();
  expect((await call("/api/session")).status).toBe(401);
  expect((await post("/api/login", { token: "wrong" })).status).toBe(401);

  const res = await post("/api/login", { token: TOKEN });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual(MONARCH_SESSION);
  const setCookie = res.headers.get("set-cookie")!;
  expect(setCookie).toMatch(/^herald_admin=[\w-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=604800$/); // no Secure over http
  const cookie = setCookie.split(";")[0]!;

  const session = await call("/api/session", { headers: { cookie } });
  expect([session.status, await session.json()]).toEqual([200, MONARCH_SESSION]);

  const out = await post("/api/logout", {}, cookie);
  expect(out.headers.get("set-cookie")).toContain("Max-Age=0");
  expect((await call("/api/session", { headers: { cookie } })).status).toBe(401);
});

test("login logs record the outcome and exclude submitted credentials and session cookies", async () => {
  const { post } = start();
  const logs: string[] = [];
  running.push({ stop: bus.on("log", (e) => void logs.push(e.text)) });
  await post("/api/login", { token: "private-guess" });
  const res = await post("/api/login", { token: TOKEN });
  const raw = logs.join("\n");
  expect(raw).toContain("Token login failed from 127.0.0.1");
  expect(raw).toContain("Token login succeeded for monarch");
  for (const value of [TOKEN, "private-guess", res.headers.get("set-cookie")!.split(";")[0]!.split("=")[1]!]) {
    expect(raw).not.toContain(value);
  }
});

test("the courtier token signs in as its courtier, who may look, but not change what's the monarch's alone", async () => {
  const { call, post } = start(build, { token: COURTIER_TOKEN, userId: COURTIER });
  const res = await post("/api/login", { token: COURTIER_TOKEN });
  expect(await res.json()).toEqual({ authenticated: true, user: { id: COURTIER, name: "Colden", avatar: null, role: "courtier" } });
  const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
  expect((await call("/api/session", { headers: { cookie } })).status).toBe(200);
  const put = await call("/api/settings/model", {
    method: "PUT",
    headers: { ...JSON_HEADERS, cookie },
    body: JSON.stringify({ model: "claude-haiku-5-5", effort: "low" }),
  });
  expect(put.status).toBe(403);
  // The monarch's token still signs in as the monarch beside it.
  expect(await (await post("/api/login", { token: TOKEN })).json()).toEqual(MONARCH_SESSION);
});

test("the courtier token signs no one in when its user isn't a courtier, the monarch included", async () => {
  for (const userId of [MONARCH, "300000000000000003"]) {
    const { post } = start(build, { token: COURTIER_TOKEN, userId });
    const res = await post("/api/login", { token: COURTIER_TOKEN });
    expect(res.status).toBe(403);
    expect(res.headers.get("set-cookie")).toBeNull();
  }
});

test("without a courtier login set up, its token is just a wrong one", async () => {
  const { post } = start();
  expect((await post("/api/login", { token: COURTIER_TOKEN })).status).toBe(401);
});

test("repeated failed logins from one address are refused for a while, even with the right token", async () => {
  const { post } = start();
  for (let i = 0; i < 5; i++) expect((await post("/api/login", { token: "guess" })).status).toBe(401);
  const locked = await post("/api/login", { token: TOKEN });
  expect(locked.status).toBe(429);
  expect(Number(locked.headers.get("retry-after"))).toBeGreaterThan(0);
});

test("a lockout ends, and an address's failures are forgotten once it stays quiet for as long again", () => {
  const auth = createAuth({ token: TOKEN, roleOf: () => null });
  const t0 = Date.now();
  const at = (ms: number) => setSystemTime(new Date(t0 + ms));
  try {
    at(0);
    for (let i = 0; i < 5; i++) expect(auth.login("guess", "ip")).toEqual({ ok: false });
    expect(auth.login(TOKEN, "ip")).toEqual({ ok: false, retryAfterSeconds: 30 });
    expect(auth.login(TOKEN, "other ip").ok).toBe(true);

    at(31_000); // the wait is over, but the failures still count: one more doubles the next wait
    expect(auth.login("guess", "ip")).toEqual({ ok: false });
    expect(auth.login(TOKEN, "ip")).toEqual({ ok: false, retryAfterSeconds: 60 });

    at(31_000 + 2 * 60_000 + 1); // that wait, then as long again with no failures: forgotten
    expect(auth.login("guess", "ip")).toEqual({ ok: false });
    expect(auth.login(TOKEN, "ip").ok).toBe(true);
  } finally {
    setSystemTime();
  }
});

test("X-Forwarded-For names the client only when a proxy on this machine sent it, and its last entry is the proxy's", () => {
  const from = (peer: string | null, forwarded?: string) =>
    clientAddress(new Request("http://admin/api/login", { headers: forwarded ? { "x-forwarded-for": forwarded } : {} }), {
      requestIP: () => (peer ? { address: peer } : null),
    });
  for (const loopback of ["127.0.0.1", "127.1.2.3", "::1", "::ffff:127.0.0.1"]) {
    expect([loopback, from(loopback, "100.64.0.7")]).toEqual([loopback, "100.64.0.7"]); // tailscale serve
  }
  expect(from("127.0.0.1")).toBe("127.0.0.1"); // straight from this machine, with no proxy
  expect(from("127.0.0.1", "1.2.3.4, 100.64.0.7")).toBe("100.64.0.7"); // the client's own entries come first, the proxy's last
  for (const other of ["100.64.0.9", "192.168.1.5", "8.8.8.8", "fd7a:115c:a1e0::1"]) {
    expect([other, from(other, "1.2.3.4")]).toEqual([other, other]); // nobody else can name their own address
  }
  expect(from(null, "1.2.3.4")).toBe("unknown");
});

test("behind a proxy on this machine, failed logins are counted per forwarded address, not for everyone", async () => {
  const { call } = start();
  const login = (token: string, forwardedFor: string) =>
    call("/api/login", { method: "POST", headers: { ...JSON_HEADERS, "x-forwarded-for": forwardedFor }, body: JSON.stringify({ token }) });
  for (let i = 0; i < 5; i++) expect((await login("guess", "100.64.0.1")).status).toBe(401);
  expect((await login(TOKEN, "100.64.0.1")).status).toBe(429); // that client waits...
  expect((await login(TOKEN, "100.64.0.2")).status).toBe(200); // ...and another doesn't
});

test("a session is for a user: it lasts a week, and their role is looked up on every request", () => {
  let role: "monarch" | "courtier" | null = "courtier";
  const auth = createAuth({ token: TOKEN, roleOf: () => role });
  const sessionFor = (identity: { id: string; name: string; avatar: string | null }) => {
    const base = new Request("http://admin/api/session");
    const cookie = auth.signIn(identity, base).split(";")[0]!;
    return new Request(base, { headers: { cookie } });
  };
  const una = { id: "u1", name: "Una", avatar: "https://cdn.example/u1.png" };
  const req = sessionFor(una);
  expect(auth.sessionUser(req)).toEqual({ ...una, role: "courtier" });
  role = "monarch"; // appointed higher: no new login needed
  expect(auth.sessionUser(req)?.role).toBe("monarch");
  role = null; // dismissed
  expect(auth.sessionUser(req)).toBeNull();
  role = "courtier"; // appointed again: the dismissal ended the session for good
  expect(auth.sessionUser(req)).toBeNull();
  expect(auth.sessionUser(new Request("http://admin/api/session"))).toBeNull(); // no cookie, no session

  const t0 = Date.now();
  try {
    const week = sessionFor(una);
    setSystemTime(new Date(t0 + 7 * DAY_MS - 1000));
    expect(auth.sessionUser(week)?.id).toBe("u1");
    setSystemTime(new Date(t0 + 7 * DAY_MS + 1000));
    expect(auth.sessionUser(week)).toBeNull();
  } finally {
    setSystemTime();
  }
});

test("the token logs in as the monarch", async () => {
  const f = await startFixture();
  running.push(f);
  const session = await fetch(`${f.admin.url}/api/session`, { headers: { cookie: f.cookie } });
  expect(await session.json()).toEqual(MONARCH_SESSION);
  const change = await f.call("/api/code/validate", { method: "POST", body: { code: "return 1;" } }); // only the monarch may POST
  expect(change.status).toBe(200);
});

/**
 * The changes open to the court: signing out, and their own tasks, Studio sessions and AI requests (each route checks
 * what's theirs, see court.test.ts). Every other change is the monarch's alone.
 */
/**
 * Placeholders for path params, tried in turn: anything, a row id, a Discord id. Each is well formed but names nothing, so
 * neither the courtier's request nor the monarch's changes what the other's finds.
 */
const PLACEHOLDERS = ["x", "999999999", "300000000000000009"];

const COURT_CHANGES = [
  "POST /api/logout",
  "PUT /api/tasks/:id",
  "POST /api/tasks/:id/restart",
  "POST /api/tasks/:id/cancel",
  "POST /api/studio/sessions",
  "POST /api/studio/open",
  "PATCH /api/studio/sessions/:id",
  "POST /api/studio/sessions/:id/turn",
  "POST /api/studio/sessions/:id/start",
  "DELETE /api/studio/sessions/:id",
  "POST /api/code/validate",
  "POST /api/ai/ask",
  "POST /api/ai/code",
  "POST /api/ai/triage",
];

test("a courtier may read everything not kept for the monarch, and change only what's open to the court, on every route there is", async () => {
  const f = await startFixture();
  running.push(f);
  /**
   * The status a route answers `userId`'s session with: path parameters filled in with a placeholder its params schema
   * takes (so the request gets past validation to `run`), and an empty JSON body.
   */
  async function statusOf(r: ApiRoute<any, any>, userId: string): Promise<number> {
    const hangUp = new AbortController(); // the event stream never ends: hang up once its headers are in
    try {
      const res = await fetch(f.admin.url + r.path.replace(/:(\w+)/g, (_, name: string) => placeholder(r, name)), {
        method: r.method,
        headers: { cookie: f.cookieFor(userId), ...JSON_HEADERS },
        body: r.method === "GET" ? undefined : "{}",
        signal: hangUp.signal,
      });
      return res.status;
    } finally {
      hangUp.abort();
    }
  }

  /** The first of a few well-formed ids that `r`'s schema takes for path param `name` ("x" where nothing checks it). */
  function placeholder(r: ApiRoute<any, any>, name: string): string {
    const schema = (r.params as z.ZodObject | undefined)?.shape[name];
    const taken = PLACEHOLDERS.find((p) => !schema || schema.safeParse(p).success);
    expect([r.path, name, taken]).not.toEqual([r.path, name, undefined]);
    return taken!;
  }

  const routes = ROUTES.filter((r) => r.access !== "public"); // login needs no session
  expect(routes.length).toBeGreaterThan(20);
  for (const r of routes) {
    const label = `${r.method} ${r.path}`;
    const [courtier, monarch] = [await statusOf(r, COURTIER), await statusOf(r, MONARCH)];
    const reads = r.access === "court" || (r.access === undefined && r.method === "GET");
    expect([label, courtier === 403]).toEqual([label, !reads]); // refused where something changes and where a read is the monarch's, unless the route opts out
    expect([label, monarch === 401 || monarch === 403]).toEqual([label, false]); // the monarch is never refused
    if (reads) expect([label, courtier]).toEqual([label, monarch]); // where the courtier isn't refused they get what the monarch gets
    if (reads && r.method === "GET" && !r.path.includes(":")) expect([label, courtier]).toEqual([label, 200]);
  }
  const logout = ROUTES.find((r) => r.path === "/api/logout")!;
  expect(await statusOf(logout, COURTIER)).toBe(200);
  // No other change opens to the court unnoticed.
  const opened = routes.filter((r) => r.method !== "GET" && r.access === "court").map((r) => `${r.method} ${r.path}`);
  expect(opened.sort()).toEqual([...COURT_CHANGES].sort());

  const refused = await fetch(`${f.admin.url}/api/settings/model`, {
    method: "PUT",
    headers: { cookie: f.cookieFor(COURTIER), ...JSON_HEADERS },
    body: JSON.stringify({ model: "claude-haiku-5-5", effort: "low" }),
  });
  expect([refused.status, await refused.json()]).toEqual([403, { error: "Only the monarch may do that." }]);
});

test("a courtier dismissed from the court is refused on their next request, and stays out when appointed again", async () => {
  const f = await startFixture();
  running.push(f);
  const cookie = f.cookieFor(COURTIER);
  const session = async () => {
    const res = await fetch(`${f.admin.url}/api/session`, { headers: { cookie } });
    return [res.status, await res.json()];
  };
  expect(await session()).toEqual([200, { authenticated: true, user: { id: COURTIER, name: "Colden", avatar: null, role: "courtier" } }]);

  expect((await f.call(`/api/users/${COURTIER}/court`, { method: "DELETE" })).status).toBe(200); // the monarch dismisses them
  expect((await session())[0]).toBe(401);
  f.store.addCourtier(COURTIER, "Colden"); // appointed again: their session was dropped, so it doesn't come back
  expect((await session())[0]).toBe(401);
});

test("a port that's taken makes starting throw, and leaves nothing listening to the bus", () => {
  const blocker = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  try {
    expect(() =>
      startAdmin(herald, { host: "127.0.0.1", port: blocker.port!, token: TOKEN, staticDir: build, dbPath: ":memory:" }),
    ).toThrow();
    expect(bus.listening("task.run")).toBe(false);
  } finally {
    blocker.stop(true);
  }
});

test("changes must be sent as JSON with a valid body; errors are JSON", async () => {
  const { call, post, login } = start();
  const cookie = await login();
  const form = await call("/api/logout", {
    method: "POST",
    headers: { cookie, "content-type": "application/x-www-form-urlencoded" },
    body: "a=1",
  });
  expect(form.status).toBe(415);

  const notJson = await call("/api/login", { method: "POST", headers: JSON_HEADERS, body: "{" });
  expect([notJson.status, await notJson.json()]).toEqual([400, { error: "The body isn't valid JSON." }]);
  const invalid = await post("/api/login", { token: 7 });
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ error: "The body isn't valid: token: must be a string.", issues: [{ path: ["token"] }] });

  const missing = await call("/api/x", { headers: { cookie } });
  expect([missing.status, await missing.json()]).toEqual([404, { error: "No such API route." }]);
});

test("browser policy protects the login page, API replies and authentication failures", async () => {
  const { call, post } = start();
  const page = await call("/login");
  expect(page.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
  expect(page.headers.get("x-frame-options")).toBe("DENY");
  expect(page.headers.get("x-content-type-options")).toBe("nosniff");
  expect(page.headers.get("referrer-policy")).toBe("no-referrer");
  for (const response of [await call("/api/session"), await post("/api/login", { token: TOKEN })]) {
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  }
});

test("the built panel is served, other paths get index.html, and nothing outside the build is reachable", async () => {
  const { call } = start();
  const app = await call("/_app/app.js");
  expect([app.status, await app.text()]).toEqual([200, "console.log('app')"]);
  expect(app.headers.get("content-type")).toContain("javascript");
  expect(await (await call("/tasks/t123")).text()).toBe("<!doctype html>panel");
  expect(await (await call("/")).text()).toBe("<!doctype html>panel");
  for (const path of ["/../secret.txt", "/..%2fsecret.txt", "/%2e%2e%2fsecret.txt", "/_app/..%2f..%2fsecret.txt", "/%E0%A4%A"]) {
    expect(await (await call(path)).text()).toBe("<!doctype html>panel");
  }
});

test("hashed assets are cached for good and sent precompressed when the browser takes it; index.html is checked each time", async () => {
  const { admin } = start();
  const get = (path: string, accept?: string) =>
    fetch(admin.url + path, { headers: accept === undefined ? {} : { "accept-encoding": accept }, decompress: false });
  const asset = "/_app/immutable/start.abc123.js";

  const br = await get(asset, "gzip, deflate, br");
  expect([br.headers.get("content-encoding"), br.headers.get("vary"), br.headers.get("cache-control")]).toEqual([
    "br",
    "accept-encoding",
    "public, max-age=31536000, immutable",
  ]);
  expect(br.headers.get("content-type")).toContain("javascript");
  expect(brotliDecompressSync(Buffer.from(await br.arrayBuffer())).toString()).toBe(ASSET);

  const gz = await get(asset, "gzip");
  expect(gz.headers.get("content-encoding")).toBe("gzip");
  expect(Buffer.from(Bun.gunzipSync(new Uint8Array(await gz.arrayBuffer()))).toString()).toBe(ASSET);

  for (const accept of ["identity", "", "br;q=0, gzip;q=0", "*;q=0"]) {
    const plain = await get(asset, accept);
    expect([accept, plain.headers.get("content-encoding"), await plain.text()]).toEqual([accept, null, ASSET]);
  }
  expect((await get(asset, "*")).headers.get("content-encoding")).toBe("br");

  const index = await get("/tasks/t1", "gzip, br");
  expect([index.headers.get("cache-control"), index.headers.get("content-encoding")]).toEqual(["no-cache", null]); // no copy of it here
  expect((await get("/_app/immutable/missing.js")).headers.get("cache-control")).toBe("no-cache"); // the fallback, not an asset
});

test("the browser's Accept-Encoding picks the best copy there is", () => {
  expect(pickEncoding("gzip, deflate, br", ["br", "gzip"])).toBe("br");
  expect(pickEncoding("gzip, deflate, br", ["gzip"])).toBe("gzip");
  expect(pickEncoding("gzip;q=1.0, br;q=0", ["br", "gzip"])).toBe("gzip");
  expect(pickEncoding("deflate", ["br", "gzip"])).toBeNull();
  expect(pickEncoding(null, ["br", "gzip"])).toBeNull();
  expect(pickEncoding("*;q=0.5, br;q=0", ["br", "gzip"])).toBe("gzip");
  expect(pickEncoding("br, gzip", [])).toBeNull();
});

test("without a build, the panel's pages say how to build it, until it's built", async () => {
  const later = join(dir, "later");
  const { call } = start(later);
  const res = await call("/");
  expect(res.status).toBe(503);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect((await call("/tasks")).status).toBe(503);
  expect(await res.text()).toContain("bun run admin:build");
  mkdirSync(later);
  writeFileSync(join(later, "index.html"), "built at last");
  expect(await (await call("/")).text()).toBe("built at last");
});

const decoder = new TextDecoder();

/** Reads a stream until it holds an event matching `wanted`; returns every event read. */
async function readUntil(body: ReadableStream<Uint8Array>, wanted: (e: AdminEvent) => boolean): Promise<AdminEvent[]> {
  const reader = body.getReader();
  let text = "";
  const parse = () =>
    text
      .split("\n\n")
      .filter((frame) => frame.startsWith("id: "))
      .map((frame) => {
        const [id, data] = frame.split("\n");
        const e = JSON.parse(data!.slice("data: ".length)) as AdminEvent;
        expect(id).toBe(`id: ${e.seq}`);
        return e;
      });
  while (!parse().some(wanted)) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }
  reader.releaseLock();
  return parse();
}

const isStatus = (id: string) => (e: AdminEvent) => e.type === "task.status" && e.data.id === id;

test("the event stream sends bus events live over HTTP", async () => {
  const { call, login } = start();
  const cookie = await login();
  const controller = new AbortController();
  const res = await call("/api/events", { headers: { cookie }, signal: controller.signal });
  expect(res.headers.get("content-type")).toBe("text/event-stream");
  setTimeout(() => bus.emit("task.status", { id: "live", status: "done", error: null }), 10);
  const events = await readUntil(res.body!, isStatus("live"));
  expect(events.at(-1)).toEqual({
    seq: expect.any(Number),
    at: expect.any(Number),
    type: "task.status",
    data: { id: "live", status: "done", error: null },
  });
  controller.abort();
});

test("an event stream sends its headers at once, even with nothing to replay", async () => {
  const { call, login } = start();
  const cookie = await login();
  const controllers = [new AbortController(), new AbortController()];
  const first = await call("/api/events", { headers: { cookie }, signal: controllers[0]!.signal });
  const lastSeen = (await readUntil(first.body!, (e) => e.type === "log")).at(-1)!.seq; // the startup line
  const quiet = await Promise.race([
    call(`/api/events?since=${lastSeen}`, { headers: { cookie }, signal: controllers[1]!.signal }),
    Bun.sleep(1000).then(() => null),
  ]);
  expect(quiet?.status).toBe(200);
  const { value } = await quiet!.body!.getReader().read();
  expect(decoder.decode(value)).toBe("retry: 3000\n\n");
  for (const c of controllers) c.abort();
});

/** Reads a stream until its text so far holds `until` (if given) or it ends. */
async function readText(
  reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">,
  until?: string,
): Promise<{ text: string; ended: boolean }> {
  let text = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return { text, ended: true };
    text += decoder.decode(value);
    if (until && text.includes(until)) return { text, ended: false };
  }
}

test("an event stream ends at its next heartbeat once its session has: a dismissed courtier stops receiving", async () => {
  const f = await startFixture();
  running.push(f);
  jest.useFakeTimers(); // from here on, a new stream's heartbeat is the fake one
  try {
    const res = await fetch(`${f.admin.url}/api/events`, { headers: { cookie: f.cookieFor(COURTIER) } });
    const reader = res.body!.getReader();
    await readText(reader, "retry: 3000"); // opened

    jest.advanceTimersByTime(HEARTBEAT_MS); // still in the court: kept open
    expect((await readText(reader, ": heartbeat")).ended).toBe(false);

    expect((await f.call(`/api/users/${COURTIER}/court`, { method: "DELETE" })).status).toBe(200);
    jest.advanceTimersByTime(HEARTBEAT_MS); // dismissed: the next heartbeat ends it (the dismissal's own events may come first)
    expect((await readText(reader)).ended).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test("a client still holding an id from before a restart gets everything", async () => {
  const before = String(Date.now() - 1); // ids start at the time the hub was made
  const hub = createEventHub();
  running.push(hub);
  bus.emit("task.status", { id: "fresh", status: "done", error: null });
  const stream = hub.stream(new Request("http://admin/api/events", { headers: { "last-event-id": before } }));
  expect((await readUntil(stream.body!, isStatus("fresh"))).some(isStatus("fresh"))).toBe(true);
});

test("a client that stops reading is dropped once about a megabyte is waiting for it", () => {
  const hub = createEventHub();
  running.push(hub);
  for (let i = 0; i < 12; i++) bus.emit("task.status", { id: "replayed", status: "error", error: "x".repeat(100_000) });
  hub.stream(new Request("http://admin/api/events")); // never read, and opens with over a megabyte of replay
  const error = "x".repeat(100_000);
  for (let i = 0; i < 9; i++) bus.emit("task.status", { id: "big", status: "error", error });
  expect(hub.clients()).toBe(1);
  for (let i = 0; i < 3; i++) bus.emit("task.status", { id: "big", status: "error", error });
  expect(hub.clients()).toBe(0);
});

test("the hub replays what a reconnecting client missed, and forgets clients that go away", async () => {
  const hub = createEventHub();
  running.push(hub);
  const first = new AbortController();
  const stream = hub.stream(new Request("http://admin/api/events", { signal: first.signal }));
  expect(hub.clients()).toBe(1);
  bus.emit("task.status", { id: "one", status: "done", error: null });
  const seen = await readUntil(stream.body!, isStatus("one"));
  first.abort();
  expect(hub.clients()).toBe(0);

  bus.emit("task.status", { id: "two", status: "cancelled", error: null });
  const lastSeen = seen.at(-1)!.seq;
  const again = hub.stream(new Request(`http://admin/api/events?since=${lastSeen}`));
  const missed = await readUntil(again.body!, isStatus("two"));
  expect(missed.every((e) => e.seq > lastSeen)).toBe(true);
  expect(missed.some(isStatus("one"))).toBe(false);
  const viaHeader = hub.stream(new Request("http://admin/api/events", { headers: { "last-event-id": String(lastSeen) } }));
  expect((await readUntil(viaHeader.body!, isStatus("two"))).some(isStatus("one"))).toBe(false);
});
