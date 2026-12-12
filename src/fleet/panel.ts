import { join } from "node:path";
import type { Guild } from "discord.js";
import { z } from "zod";
import type { FleetOverviewResponse, FleetResponse, FleetServer, SessionUser, WorkerAction } from "../admin/api.ts";
import { type Auth, createAuth } from "../admin/auth.ts";
import { createDiscordOAuth, type Fetch } from "../admin/oauth.ts";
import { type AdminServices, apiError, buildRoutes, pathParam, route } from "../admin/registry.ts";
import { health } from "../admin/routes/overview.ts";
import { sessionRoutes } from "../admin/routes/session.ts";
import { serveStatic } from "../admin/static.ts";
import { ROOT } from "../config/index.ts";
import type { Fleet, Instance } from "./host.ts";

/**
 * A server's own API, as the panel reaches it: /api/guilds/<server>/<path>, or, while the monarch views the panel as
 * someone in that server's court, /api/guilds/<server>/as/<their id>/<path>.
 */
const GUILD_API = /^\/api\/guilds\/(\d+)\/(?:as\/(\d+)\/)?(.+)$/;

/** What the monarch may do to a server's worker. A new one is an entry here (and in WorkerAction). */
const WORKER_ACTIONS: Record<WorkerAction, (fleet: Fleet, guild: Guild) => Promise<void>> = {
  start: (fleet, guild) => fleet.startWorker(guild),
  stop: (fleet, guild) => fleet.stopWorker(guild),
  restart: (fleet, guild) => fleet.restart(guild),
};

/** The host's own routes: the servers and their workers, which no one server's worker can answer for. */
function fleetRoutes(fleet: Fleet) {
  return [
    route({ method: "GET", path: "/api/fleet", run: ({ user }): Promise<FleetResponse> => fleet.list(user.id) }),
    route({ method: "GET", path: "/api/fleet/health", access: "monarch", run: () => health(fleet.client) }),
    route({ method: "GET", path: "/api/fleet/overview", access: "monarch", run: (): Promise<FleetOverviewResponse> => fleet.overview() }),
    route({
      method: "POST",
      path: "/api/fleet/:id/:action",
      access: "monarch",
      params: z.object({
        id: pathParam.discordId("server"),
        action: z.enum(Object.keys(WORKER_ACTIONS) as [WorkerAction, ...WorkerAction[]]),
      }),
      timeout: 30,
      run: async ({ params: { id, action } }): Promise<FleetServer | Response> => {
        const guild = fleet.client.guilds.cache.get(id);
        if (!guild) return apiError("Herald isn't in that server.", 404);
        await WORKER_ACTIONS[action](fleet, guild);
        return fleet.server(guild);
      },
    }),
  ];
}

/**
 * Whom a server's worker is asked for: the session's user, or the one the monarch is viewing the panel as (`viewAs`), who
 * must be in that server's court, and only to read. Else the refusal.
 */
async function askerFor(i: Instance, user: SessionUser, viewAs: string | undefined, method: string): Promise<string | Response> {
  if (!(await i.permits(user.id).catch(() => false))) return apiError("Server inaccessible.", 403);
  if (!viewAs) return user.id;
  if (user.role !== "monarch") return apiError("Only the monarch may view the panel as someone else.", 403);
  if (method !== "GET") return apiError("Viewing the panel as someone else is read only: stop viewing to change anything.", 403);
  if (!(await i.permits(viewAs).catch(() => false))) return apiError("They aren't in this server's court.", 403);
  return viewAs;
}

/** Whom a request goes on to a server's worker as, and whether their access is checked again while a stream is open. */
interface Forwarding {
  asker: string;
  recheck: boolean;
}

/** Sends a request on to a server's worker at `path`. A stream is cut once the session ends, or (`recheck`) the asker loses access. */
async function forward(req: Request, auth: Auth, i: Instance, path: string, { asker, recheck }: Forwarding): Promise<Response> {
  const headers = new Headers(i.headers(asker));
  for (const h of ["last-event-id", "content-type"]) if (req.headers.has(h)) headers.set(h, req.headers.get(h)!);
  const abort = new AbortController();
  const signal = AbortSignal.any([abort.signal, req.signal, i.abort.signal]);
  const res = await fetch(i.url(path), {
    method: req.method,
    headers,
    signal,
    redirect: "manual",
    body: req.body ? await req.arrayBuffer() : undefined,
  });
  if (!res.body || !res.headers.get("content-type")?.match(/event-stream|ndjson/)) return res;
  const timer = setInterval(() => {
    if (!auth.sessionUser(req)) abort.abort();
    else if (recheck)
      void i
        .permits(asker)
        .then((ok) => {
          if (!ok) abort.abort();
        })
        .catch(() => abort.abort());
  }, 5000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  const reader = res.body.getReader();
  return new Response(
    new ReadableStream({
      async pull(controller) {
        try {
          const chunk = await reader.read();
          if (chunk.done) {
            clearInterval(timer);
            controller.close();
          } else controller.enqueue(chunk.value);
        } catch (e) {
          clearInterval(timer);
          controller.error(e);
        }
      },
      cancel() {
        clearInterval(timer);
        abort.abort();
      },
    }),
    { headers: res.headers, status: res.status },
  );
}

/** Host login establishes identity. Only the guild worker can authorize access to local resources. */
export function servePanel(fleet: Fleet, fetchDiscord?: Fetch) {
  const { admin, monarchId } = fleet.config;
  if (!admin.enabled) return;
  const root = join(ROOT, "admin/build");
  const auth = createAuth({
    token: admin.discord ? undefined : admin.token,
    maySignIn: async (id) => (await fleet.list(id)).length > 0,
    courtier: admin.courtierLogin,
    roleOf: (id) => (id === monarchId ? "monarch" : "courtier"),
  });
  const oauth = admin.discord && createDiscordOAuth(admin.discord, fetchDiscord);
  // Session routes receive only the bot identity. No guild store is available here.
  const services = { auth, oauth, herald: { client: fleet.client, monarchId } } as AdminServices;
  return Bun.serve({
    development: false,
    hostname: admin.host,
    port: admin.port,
    idleTimeout: 30,
    error() {
      return apiError("Dashboard request failed.", 500);
    },
    maxRequestBodySize: 1000000,
    routes: buildRoutes([...sessionRoutes, ...fleetRoutes(fleet)], services),
    async fetch(req, server) {
      const { pathname, search } = new URL(req.url);
      if (pathname === "/api") return apiError("No such API route.", 404);
      if (!pathname.startsWith("/api/")) return serveStatic(root, join(root, "index.html"), pathname, req.headers.get("accept-encoding"));
      const user = auth.sessionUser(req);
      if (!user) return apiError("Not signed in.", 401);
      const match = GUILD_API.exec(pathname);
      if (!match) return apiError("No such route.", 404);
      const [, id, viewAs, path] = match;
      const i = fleet.instances.get(id);
      if (!i) return apiError("Server inaccessible.", 403);
      const asker = await askerFor(i, user, viewAs, req.method);
      if (asker instanceof Response) return asker;
      // The worker sets per-route timeouts, including long-running AI calls and live streams.
      server.timeout(req, 0);
      // A courtier's access, and that of whoever the monarch views the panel as, can end while a stream is open.
      return forward(req, auth, i, `/api/${path}${search}`, { asker, recheck: asker !== monarchId }).catch(() =>
        apiError("Server worker unavailable.", 503),
      );
    },
  });
}
