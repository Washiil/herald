import { z } from "zod";
import { resolveChannel } from "../../discord/channels.ts";
import { channelIdFrom } from "../../util/snowflake.ts";
import type { BlockChange, BlockedChannelsResponse, BlockRequest, GuildsResponse } from "../api.ts";
import { apiError, route, takes } from "../registry.ts";
import { channelNameOf } from "../views.ts";

/** The servers Herald is in, and the channels it stays out of (as the `blocked`, `block` and `unblock` built-ins manage them). */
export const channelRoutes = [
  route({
    method: "GET",
    path: "/api/guilds",
    run: ({ herald }): GuildsResponse => {
      const home = herald.homeGuild()?.id;
      return [...herald.client.guilds.cache.values()].map((g) => ({
        id: g.id,
        name: g.name,
        icon: g.iconURL({ size: 128 }),
        home: g.id === home,
      }));
    },
  }),
  route({
    method: "GET",
    path: "/api/channels/blocked",
    run: ({ herald }): BlockedChannelsResponse =>
      herald.store.blockedChannels().map((row) => {
        const seen = herald.client.channels.cache.has(row.channel_id);
        return { ...row, name: channelNameOf(herald, row.channel_id) ?? row.name, seen };
      }),
  }),
  route({
    method: "POST",
    path: "/api/channels/blocked",
    body: takes<BlockRequest>()(z.object({ channel: z.string().trim().min(1) })),
    run: ({ herald, body }): BlockChange | Response => {
      const channel = resolveChannel(herald.homeGuild(), body.channel);
      if (typeof channel === "string") return apiError(channel, 400);
      return { ...channel, changed: herald.store.blockChannel(channel.id, channel.name) };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/channels/blocked/:id",
    // A channel's id, or its <#mention>.
    params: z.object({ id: z.string().transform(channelIdFrom).pipe(z.string("must be a channel id or mention")) }),
    run: ({ herald, params: { id } }): BlockChange => {
      const name = herald.store.blockedChannels().find((r) => r.channel_id === id)?.name ?? null;
      return { id, name, changed: herald.store.unblockChannel(id) };
    },
  }),
];
