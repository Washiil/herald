import type { Client } from "discord.js";
import { isFailing } from "../../runtime/tasks/index.ts";
import { DAY_MS, startOfDay } from "../../util/time.ts";
import type { Health, OverviewResponse } from "../api.ts";
import { decreesSince, lastDays, spendByDay } from "../queries.ts";
import { route } from "../registry.ts";

/** How many days the overview's spend chart covers. */
const CHART_DAYS = 30;

/** Whether Herald is up and connected to Discord. */
function health(client: Client): Health {
  return {
    ready: client.isReady(),
    pingMs: client.ws.ping,
    uptimeSeconds: Math.round(process.uptime()),
    memoryBytes: process.memoryUsage().rss,
    guilds: client.guilds.cache.size,
  };
}

/** The panel's front page: health, spend, today's decrees and how the tasks are doing. */
export const overviewRoutes = [
  route({
    method: "GET",
    path: "/api/overview",
    run: ({ herald: { client, store, monarchId, tasks } }): OverviewResponse => {
      const today = startOfDay();
      return {
        health: health(client),
        spend: { today: store.usageSince(today), lastSevenDays: store.usageSince(Date.now() - 7 * DAY_MS), allTime: store.usageSince(0) },
        decreesToday: decreesSince(store.db, today),
        activeTasks: store.activeTasks().length,
        failingTasks: tasks.list().filter(isFailing).length,
        spendByDay: spendByDay(store.db, monarchId, lastDays(CHART_DAYS)),
      };
    },
  }),
];
