import type { LogsResponse } from "../api.ts";
import { route } from "../registry.ts";

/** The latest log lines; new ones arrive on the event stream. */
export const logRoutes = [
  route({
    method: "GET",
    path: "/api/logs",
    run: ({ hub }): LogsResponse => hub.recentLogs(),
  }),
];
