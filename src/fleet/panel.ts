import { join } from "node:path";
import { createAuth } from "../admin/auth.ts";
import { createDiscordOAuth } from "../admin/oauth.ts";
import { type AdminServices, apiError, buildRoutes, json } from "../admin/registry.ts";
import { sessionRoutes } from "../admin/routes/session.ts";
import { serveStatic } from "../admin/static.ts";
import { ROOT } from "../config/index.ts";
import type { Fleet } from "./host.ts";

/** Host login establishes identity. Only the guild worker can authorize access to local resources. */
export function servePanel(fleet: Fleet) {
  const { admin, monarchId } = fleet.config;
  if (!admin.enabled) return;
  const root = join(ROOT, "admin/build");
  const auth = createAuth({
    token: admin.token,
    courtier: admin.courtierLogin,
    roleOf: (id) => (id === monarchId ? "monarch" : "courtier"),
  });
  const oauth = admin.discord && createDiscordOAuth(admin.discord);
  // Session routes receive only the bot identity. No guild store is available here.
  const services = { auth, oauth, herald: { client: fleet.client, monarchId } } as AdminServices;
  return Bun.serve({
    hostname: admin.host,
    port: admin.port,
    idleTimeout: 0,
    maxRequestBodySize: 1000000,
    routes: buildRoutes(sessionRoutes, services),
    async fetch(req) {
      const { pathname, search } = new URL(req.url);
      if (!pathname.startsWith("/api/")) return serveStatic(root, join(root, "index.html"), pathname, req.headers.get("accept-encoding"));
      const user = auth.sessionUser(req);
      if (!user) return apiError("Not signed in.", 401);
      if (pathname === "/api/guilds" && req.method === "GET") return json(await fleet.list(user.id));
      const match = /^\/api\/guilds\/(\d+)\/(.+)$/.exec(pathname);
      if (!match) return apiError("No such route.", 404);
      const [, id, path] = match;
      const guild = fleet.client.guilds.cache.get(id);
      if (
        path === "restart" &&
        guild &&
        user.role === "monarch" &&
        req.method === "POST" &&
        req.headers.get("content-type") === "application/json"
      ) {
        await fleet.restart(guild);
        return json({ ok: true });
      }
      const i = fleet.instances.get(id);
      if (!i || !(await i.permits(user.id).catch(() => false))) return apiError("Server inaccessible.", 403);
      const headers = new Headers(i.headers(user.id));
      for (const h of ["last-event-id", "content-type"]) if (req.headers.has(h)) headers.set(h, req.headers.get(h)!);
      const abort = new AbortController();
      const signal = AbortSignal.any([abort.signal, req.signal, i.abort.signal]);
      const res = await fetch(i.url(`/api/${path}${search}`), {
        method: req.method,
        headers,
        signal,
        redirect: "manual",
        body: req.body ? await req.arrayBuffer() : undefined,
      });
      if (!res.body || !res.headers.get("content-type")?.match(/event-stream|ndjson/)) return res;
      const timer = setInterval(() => {
        if (!auth.sessionUser(req)) abort.abort();
        else if (user.role === "courtier")
          void i
            .permits(user.id)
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
    },
  });
}
