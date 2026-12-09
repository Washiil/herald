import type { Client } from "discord.js";
import type { Herald } from "../../bot/herald.ts";
import { DAY_MS } from "../../util/time.ts";
import type { ActiveUser, Health, OverviewResponse } from "../api.ts";
import {
  decreeCounts,
  decreesByDay,
  decreesByUser,
  decreesPage,
  failedDecrees,
  lastDays,
  spendByDay,
  spendByUser,
  usageIn,
} from "../queries.ts";
import { route } from "../registry.ts";
import { avatarOf, decreeSummaries, namer, roleOf, taskSummaries } from "../views.ts";

/** How many days the overview's charts cover. */
const CHART_DAYS = 30;
/** How many days "lately" is, for spend compared with the week before and the most active people. */
const WEEK_DAYS = 7;
const RECENT_DECREES = 6;
const FAILED_DECREES = 5;
const ACTIVE_USERS = 5;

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

/** The last `ms` before `now`, and the same length before that. */
function lastAndBefore(ms: number, now = Date.now()) {
  return { last: { from: now - ms, to: now + 1 }, before: { from: now - 2 * ms, to: now - ms } };
}

/** Who gave the most decrees lately, with what they were charged. */
function activeUsers(herald: Herald, days: number): ActiveUser[] {
  const range = lastDays(days);
  const spend = new Map(spendByUser(herald.store.db, herald.monarchId, range).map((s) => [s.userId, s.cost]));
  const name = namer(herald);
  return decreesByUser(herald.store.db, herald.monarchId, range, ACTIVE_USERS).map((u) => ({
    ...u,
    name: name(u.userId),
    avatar: avatarOf(herald, u.userId),
    role: roleOf(herald, u.userId),
    spend: spend.get(u.userId) ?? 0,
  }));
}

/** The panel's front page: health, spend, decrees, tasks that need a look, and who's been busy. */
export const overviewRoutes = [
  route({
    method: "GET",
    path: "/api/overview",
    run: ({ herald }): OverviewResponse => {
      const { client, store, monarchId, tasks } = herald;
      const db = store.db;
      const week = lastAndBefore(WEEK_DAYS * DAY_MS);
      const day = lastAndBefore(DAY_MS);
      const chart = lastDays(CHART_DAYS);
      const running = tasks.list();
      const failing = new Set(running.flatMap((t) => (t.failures ? [t.id] : [])));
      const active = store.activeTasks();
      return {
        health: health(client),
        model: { model: herald.agent.claude.model, effort: herald.agent.claude.effort },
        spend: {
          today: usageIn(db, lastDays(1)),
          lastSevenDays: usageIn(db, week.last),
          previousSevenDays: usageIn(db, week.before),
          allTime: usageIn(db, { from: 0, to: Number.MAX_SAFE_INTEGER }),
        },
        decrees: { lastDay: decreeCounts(db, day.last), dayBefore: decreeCounts(db, day.before) },
        activeTasks: active.length,
        dormantTasks: active.length - running.length,
        failingTasks: taskSummaries(
          herald,
          active.filter((t) => failing.has(t.id)),
        ),
        spendByDay: spendByDay(db, monarchId, chart),
        decreesByDay: decreesByDay(db, chart),
        recentDecrees: decreeSummaries(herald, decreesPage(db, { limit: RECENT_DECREES })),
        failedDecrees: decreeSummaries(herald, failedDecrees(db, day.last, FAILED_DECREES)),
        activeUsers: activeUsers(herald, WEEK_DAYS),
      };
    },
  }),
];
