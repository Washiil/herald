import { z } from "zod";
import { HANDLED_AS } from "../../db/index.ts";
import type { InboxResponse } from "../api.ts";
import { param, route } from "../registry.ts";

/** A channel's name from Discord's cache; DMs and channels Herald can't see have none. */
const channelName = (channel: unknown) =>
  channel && typeof channel === "object" && "name" in channel && typeof channel.name === "string" ? channel.name : null;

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
    run: ({ herald, query }): InboxResponse =>
      herald.store.inbound(query).map((m) => ({ ...m, channelName: channelName(herald.client.channels.cache.get(m.channel_id)) })),
  }),
];
