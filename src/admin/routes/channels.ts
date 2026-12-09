import { z } from "zod";
import { resolveChannel } from "../../discord/channels.ts";
import { channelIdFrom } from "../../util/snowflake.ts";
import type { BlockChange, BlockedChannelsResponse } from "../api.ts";
import { apiError, route } from "../registry.ts";

/** Channels Herald stays out of, as the `blocked`, `block` and `unblock` built-ins manage them. */
export const channelRoutes = [
  route({
    method: "GET",
    path: "/api/channels/blocked",
    run: ({ herald }): BlockedChannelsResponse =>
      herald.store.blockedChannels().map((row) => {
        const live = herald.client.channels.cache.get(row.channel_id);
        const name = live && "name" in live && live.name ? live.name : null;
        return { ...row, name: name ?? row.name, seen: !!live };
      }),
  }),
  route({
    method: "POST",
    path: "/api/channels/blocked",
    body: z.object({ channel: z.string().trim().min(1) }),
    run: ({ herald, body }): BlockChange | Response => {
      const channel = resolveChannel(herald.homeGuild(), body.channel);
      if (typeof channel === "string") return apiError(channel, 400);
      return { ...channel, changed: herald.store.blockChannel(channel.id, channel.name) };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/channels/blocked/:id",
    run: ({ herald, params }): BlockChange | Response => {
      const id = channelIdFrom(params.id!);
      if (!id) return apiError("That isn't a channel id.", 400);
      const name = herald.store.blockedChannels().find((r) => r.channel_id === id)?.name ?? null;
      return { id, name, changed: herald.store.unblockChannel(id) };
    },
  }),
];
