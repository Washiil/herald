import { z } from "zod";
import type { UsageResponse } from "../api.ts";
import { daysBetween, lastDays, spendByDay, spendByModel, spendByUser } from "../queries.ts";
import { apiError, param, route } from "../registry.ts";
import { people } from "../views.ts";

const DEFAULT_DAYS = 30;
const TOP_ITEMS = 10;

/**
 * Where the money went: over the last `days` days, or the days `from` to `to`. Days are Herald's own
 * (its time zone), as spend is bucketed by them, whatever time zone the browser is in.
 */
export const usageRoutes = [
  route({
    method: "GET",
    path: "/api/usage",
    query: z.object({ days: z.coerce.number().int().min(1).max(3660).optional(), from: param.date(), to: param.date() }),
    run: ({ herald, query: { days, from, to } }): UsageResponse | Response => {
      const { store, monarchId } = herald;
      if (days !== undefined && (from || to)) return apiError("Give either days, or from and to.", 400);
      if (!from !== !to) return apiError("Give both from and to (YYYY-MM-DD).", 400);
      if (from && to && from > to) return apiError("from must not be after to.", 400);
      const range = from && to ? daysBetween(from, to) : lastDays(days ?? DEFAULT_DAYS);
      const person = people(herald);
      return {
        ...range,
        byDay: spendByDay(store.db, monarchId, range),
        byModel: spendByModel(store.db, range),
        byUser: spendByUser(store.db, monarchId, range).map((u) => {
          const { name, avatar } = person(u.userId);
          return { ...u, name, avatar };
        }),
        topCommands: store.topCommands(TOP_ITEMS),
        topTasks: store.topTasks(TOP_ITEMS),
      };
    },
  }),
];
