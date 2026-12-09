import { z } from "zod";
import { HANDLED_AS } from "../../db/index.ts";
import type { InboxResponse } from "../api.ts";
import { param, route } from "../registry.ts";
import { inboxMessages } from "../views.ts";

/** Every DM and @mention Herald got, filtered and paged by time. */
export const inboxRoutes = [
  route({
    method: "GET",
    path: "/api/inbox",
    query: z.object({
      userId: z.string().min(1).optional(),
      isDm: param.flag(),
      handledAs: z.enum(HANDLED_AS).optional(),
      /** A message id: only older ones. */
      before: z.coerce.number().int().positive().optional(),
      limit: param.limit(200, 50),
    }),
    run: ({ herald, query }): InboxResponse => inboxMessages(herald, herald.store.inbound(query)),
  }),
];
