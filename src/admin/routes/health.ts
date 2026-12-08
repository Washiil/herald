import type { HealthResponse } from "../api.ts";
import { route } from "../registry.ts";

/** Whether Herald is up and connected; the overview builds on it. */
export const healthRoutes = [
  route({
    method: "GET",
    path: "/api/health",
    run: ({ herald: { client } }): HealthResponse => ({
      ready: client.isReady(),
      pingMs: client.ws.ping,
      uptimeSeconds: Math.round(process.uptime()),
      memoryBytes: process.memoryUsage().rss,
      guilds: client.guilds.cache.size,
    }),
  }),
];
