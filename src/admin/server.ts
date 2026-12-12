import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Herald } from "../bot/herald.ts";
import type { CourtierLogin, DiscordLogin } from "../config/index.ts";
import { logger } from "../util/log.ts";
import { SqlRunner } from "./ai/sql.ts";
import { type Auth, createAuth } from "./auth.ts";
import { createEventHub } from "./events.ts";
import { createDiscordOAuth, type Fetch } from "./oauth.ts";
import { apiError, buildRoutes } from "./registry.ts";
import { ROUTES } from "./routes/index.ts";
import { serveStatic } from "./static.ts";

const log = logger("admin");
const NOT_BUILT = "Herald's admin UI isn't built yet: run `bun run admin:build`, then reload.";

export interface AdminOptions {
  host: string;
  port: number;
  /** HERALD_ADMIN_TOKEN, the login password. It's kept in auth's closure and nowhere else. */
  token: string;
  /** The built panel (admin/build). */
  staticDir: string;
  /** Herald's database file, which the AI's SQL reads through its own read-only connection. */
  dbPath: string;
  /** The courtier token (config.admin.courtierLogin), for seeing the panel as the court does; off without it. */
  courtierLogin?: CourtierLogin;
  /** Signing in with Discord (config.admin.discord); replaces token login. */
  discord?: DiscordLogin;
  /** `fetch` as Discord's API is reached with. Tests pass a fake. */
  fetchDiscord?: Fetch;
}

export interface AdminServer {
  url: string;
  /** The panel's sessions, as its routes check them. */
  auth: Auth;
  /** Ends every event stream and closes the server. */
  stop(): Promise<void>;
}

/** Serves the admin API, and the built panel for every other path. */
export function startAdmin(
  herald: Herald,
  { host, port, token, courtierLogin, staticDir, dbPath, discord, fetchDiscord }: AdminOptions,
): AdminServer {
  const root = resolve(staticDir);
  const index = join(root, "index.html");
  if (!existsSync(index)) log.warn("Admin UI not built: run `bun run admin:build`");

  const hub = createEventHub();
  const sql = new SqlRunner(dbPath);
  // A user's role is asked on every request, so appointing or dismissing someone takes effect at once.
  const auth = createAuth({
    token: discord ? undefined : token,
    courtier: courtierLogin,
    roleOf: (userId) => herald.requesterFor(userId, userId)?.role ?? null,
  });
  const oauth = discord && createDiscordOAuth(discord, fetchDiscord);
  let server: Bun.Server<undefined>;
  try {
    server = Bun.serve({
      hostname: host,
      port,
      maxRequestBodySize: 1_000_000, // the largest body the panel sends is code, capped at 100 KB
      routes: buildRoutes(ROUTES, { herald, auth, hub, sql, oauth }),
      fetch: (req) => {
        const { pathname } = new URL(req.url);
        if (pathname === "/api" || pathname.startsWith("/api/")) return apiError("No such API route.", 404);
        // Checked each time, so building the panel while Herald runs works on the next reload.
        if (!existsSync(index)) return new Response(NOT_BUILT, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
        return serveStatic(root, index, pathname, req.headers.get("accept-encoding"));
      },
    });
  } catch (err) {
    hub.stop(); // e.g. the port is taken: don't leave the hub listening to the bus
    throw err;
  }
  const url = `http://${host}:${server.port}`;
  log.info(`Admin panel on ${url}`);
  if (discord) {
    const { origin } = new URL(discord.redirectUri);
    log.info(`Discord login on ${origin}; its redirect URI to register with Discord is ${discord.redirectUri}`);
  }
  return {
    url,
    auth,
    stop: async () => {
      hub.stop();
      await sql.stop();
      await server.stop(true);
    },
  };
}
