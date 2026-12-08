import { z } from "zod";
import type { UsageResponse } from "../api.ts";
import { lastDays, spendByDay, spendByModel, spendByUser } from "../queries.ts";
import { apiError, param, route } from "../registry.ts";
import { nameOf } from "../views.ts";

const DEFAULT_DAYS = 30;
const TOP_ITEMS = 10;

/** Where the money went in a time range. */
export const usageRoutes = [
  route({
    method: "GET",
    path: "/api/usage",
    query: z.object({ from: param.time(), to: param.time() }),
    run: ({ herald, query }): UsageResponse | Response => {
      const { store, monarchId } = herald;
      const range = { from: query.from ?? lastDays(DEFAULT_DAYS).from, to: query.to ?? Date.now() + 1 };
      if (range.from >= range.to) return apiError("from must be before to (from defaults to 30 days ago).", 400);
      return {
        ...range,
        byDay: spendByDay(store.db, monarchId, range),
        byModel: spendByModel(store.db, range),
        byUser: spendByUser(store.db, monarchId, range).map((u) => ({ ...u, name: nameOf(herald, u.userId) })),
        topCommands: store.topCommands(TOP_ITEMS),
        topTasks: store.topTasks(TOP_ITEMS),
      };
    },
  }),
];
