import type { FoundChannel } from "../discord/channels.ts";
import type { Builtin, BuiltinEnv } from "./types.ts";

/** A channel as a command names it: `#name`, `<#id>`, an id, or `channel <name>`. */
const CHANNEL = String.raw`(channel\s+\S+|<#\d+>|\d{15,}|#\S+)`;

const named = ({ id, name }: FoundChannel) => `<#${id}>${name ? ` (#${name})` : ""}`;

/** A monarch-only `<verb> #channel` built-in: finds the channel, then `act`s on it. */
function channelCommand(verb: string, about: string, act: (channel: FoundChannel, env: BuiltinEnv) => string): Builtin {
  return {
    words: [verb],
    usage: `${verb} #channel`,
    about,
    pattern: new RegExp(`^${verb}\\s+${CHANNEL}$`, "i"),
    monarchOnly: true,
    run: (m, env) => {
      const channel = env.findChannel(m[1]!.replace(/^channel\s+/i, ""));
      return typeof channel === "string" ? channel : act(channel, env);
    },
  };
}

export const channelBuiltins: Builtin[] = [
  {
    words: ["blocked"],
    usage: "blocked",
    about: "list channels Herald ignores",
    pattern: /^blocked(\s+channels)?$/i,
    run: (_, { store }) => {
      const list = store.blockedChannels();
      if (!list.length) return "No channels are blocked.";
      return `**Blocked channels** (Herald ignores commands there and won't read or act in them)\n${list.map((r) => named({ id: r.channel_id, name: r.name })).join("\n")}`;
    },
  },
  channelCommand("block", "ignore a channel or category", (channel, { store }) => {
    if (!store.blockChannel(channel.id, channel.name)) return `${named(channel)} is already blocked.`;
    return `Blocked ${named(channel)}. Herald will ignore commands there and won't read or act in it, its threads included (or, for a category, its channels).`;
  }),
  channelCommand("unblock", "stop ignoring it", (channel, { store }) => {
    if (!store.unblockChannel(channel.id)) return `${named(channel)} wasn't blocked.`;
    return `Unblocked ${named(channel)}.`;
  }),
];
