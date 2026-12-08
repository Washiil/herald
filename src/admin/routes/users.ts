import { z } from "zod";
import { appointCourtier, dismissCourtier } from "../../builtins/court.ts";
import { userIdFrom } from "../../util/snowflake.ts";
import type { CourtChange, UserDetail } from "../api.ts";
import { decreesOf, lastDays, spendByDay, tasksOf, userFacts } from "../queries.ts";
import { apiError, param, route } from "../registry.ts";
import { decreeSummaries, orderSummary, taskSummaries, userSummary } from "../views.ts";

const MAX_USERS = 1000;
/** How much of a user's history their page shows. */
const RECENT = 50;
const CHART_DAYS = 30;

/** Everyone Herald has heard from, and the court. */
export const userRoutes = [
  route({
    method: "GET",
    path: "/api/users",
    query: z.object({ limit: param.limit(MAX_USERS, MAX_USERS) }),
    run: ({ herald, query }) => userFacts(herald.store.db, herald.monarchId, query).map((f) => userSummary(herald, f)),
  }),
  route({
    method: "GET",
    path: "/api/users/:id",
    run: ({ herald, params: { id } }): UserDetail | Response => {
      const { store, monarchId } = herald;
      const [facts] = userFacts(store.db, monarchId, { userId: id, limit: 1 });
      if (!facts) return apiError("Herald has never heard from that user.", 404);
      return {
        ...userSummary(herald, facts),
        messages: store.inbound({ userId: id, limit: RECENT }),
        dms: store.outboundDms(id, RECENT),
        recentDecrees: decreeSummaries(herald, decreesOf(store.db, monarchId, id, RECENT)),
        tasks: taskSummaries(herald, tasksOf(store.db, monarchId, id, RECENT)),
        orders: store
          .orders()
          .filter((o) => (o.owner_id ?? monarchId) === id)
          .map(orderSummary),
        spendByDay: spendByDay(store.db, monarchId, lastDays(CHART_DAYS), id),
      };
    },
  }),
  route({
    method: "POST",
    path: "/api/users/:id/court",
    body: z.object({ name: z.string().trim().min(1).max(100) }),
    run: ({ herald, params: { id }, body }): CourtChange | Response => {
      if (userIdFrom(id) !== id) return apiError("That isn't a Discord user id.", 400);
      const bot = herald.client.users.cache.get(id)?.bot ?? false;
      const appointed = appointCourtier(herald.store, herald.monarchId, { id, name: body.name, bot });
      if (typeof appointed === "string") return apiError(appointed, 400);
      return { inCourt: true, changed: appointed.changed };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/users/:id/court",
    run: ({ herald, params: { id } }): CourtChange | Response => {
      if (id === herald.monarchId) return apiError("The monarch rules the court; they can't be removed from it.", 400);
      const cancelledTasks = dismissCourtier(herald, id);
      if (cancelledTasks === null) return apiError("They aren't in the court.", 404);
      return { inCourt: false, changed: true, cancelledTasks };
    },
  }),
];
