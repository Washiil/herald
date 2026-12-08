import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import type { Herald } from "../bot/herald.ts";
import { logger } from "../util/log.ts";
import { SqlRunner } from "./ai/sql.ts";
import { createAuth } from "./auth.ts";
import { createEventHub } from "./events.ts";
import { apiError, buildRoutes } from "./registry.ts";
import { ROUTES } from "./routes/index.ts";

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
}

export interface AdminServer {
  url: string;
  /** Ends every event stream and closes the server. */
  stop(): Promise<void>;
}

/** Serves the admin API, and the built panel for every other path. */
export function startAdmin(herald: Herald, { host, port, token, staticDir, dbPath }: AdminOptions): AdminServer {
  const root = resolve(staticDir);
  const index = join(root, "index.html");
  if (!existsSync(index)) log.warn("Admin UI not built: run `bun run admin:build`");

  const hub = createEventHub();
  const sql = new SqlRunner(dbPath);
  let server: Bun.Server<undefined>;
  try {
    server = Bun.serve({
      hostname: host,
      port,
      maxRequestBodySize: 1_000_000, // the largest body the panel sends is code, capped at 100 KB
      routes: buildRoutes(ROUTES, { herald, auth: createAuth(token), hub, sql }),
      fetch: (req) => {
        const { pathname } = new URL(req.url);
        if (pathname === "/api" || pathname.startsWith("/api/")) return apiError("No such API route.", 404);
        // Checked each time, so building the panel while Herald runs works on the next reload.
        if (!existsSync(index)) return new Response(NOT_BUILT, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
        return serveStatic(root, index, pathname);
      },
    });
  } catch (err) {
    hub.stop(); // e.g. the port is taken: don't leave the hub listening to the bus
    throw err;
  }
  const url = `http://${host}:${server.port}`;
  log.info(`Admin panel on ${url}`);
  return {
    url,
    stop: async () => {
      hub.stop();
      await sql.stop();
      await server.stop(true);
    },
  };
}

/** A file under `root`, or index.html for anything else (the panel routes in the browser). Nothing outside `root` is ever served. */
async function serveStatic(root: string, index: string, pathname: string): Promise<Response> {
  const path = within(root, pathname);
  const file = path && (await isFile(path)) ? path : index;
  return new Response(Bun.file(file));
}

const isFile = (path: string) =>
  stat(path)
    .then((s) => s.isFile())
    .catch(() => false);

/** The file a URL path names under `root`, or null if it's malformed or would lead outside it. */
function within(root: string, pathname: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  const path = resolve(root, `.${decoded}`);
  return path.startsWith(root + sep) ? path : null;
}
