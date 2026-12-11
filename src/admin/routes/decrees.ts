import { z } from "zod";
import { commandCode } from "../../db/index.ts";
import type { DecreeDetail, DecreesResponse } from "../api.ts";
import { decreesPage, messageOf, tasksStartedBy } from "../queries.ts";
import { apiError, param, pathParam, route } from "../registry.ts";
import { channelNameOf, decreeSummaries, inboxMessages, taskSummaries } from "../views.ts";

/** Decrees: what was asked, what ran, what it cost. */
export const decreeRoutes = [
  route({
    method: "GET",
    path: "/api/decrees",
    query: z.object({
      before: z.coerce.number().int().positive().optional(),
      status: z.enum(["running", "ok", "error", "declined"]).optional(),
      limit: param.limit(200, 50),
    }),
    run: ({ herald, query }): DecreesResponse => decreeSummaries(herald, decreesPage(herald.store.db, query)),
  }),
  route({
    method: "GET",
    path: "/api/decrees/:id",
    params: z.object({ id: pathParam.rowId("a decree") }),
    run: ({ herald, params }): DecreeDetail | Response => {
      const row = herald.store.getCommand(params.id);
      if (!row) return apiError("No such decree.", 404);
      const [summary] = decreeSummaries(herald, [row]);
      const message = messageOf(herald.store.db, row.id);
      return {
        ...summary!,
        code: commandCode(row),
        tasks: taskSummaries(herald, tasksStartedBy(herald.store.db, row.id)),
        message: message && inboxMessages(herald, [message])[0]!,
        channelName: channelNameOf(herald, row.channel_id),
      };
    },
  }),
];
