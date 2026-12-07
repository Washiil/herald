import type { Builtin } from "./types.ts";

/** A channel as a command names it: `#name`, `<#id>`, an id, or `channel <name>`. */
const CHANNEL = String.raw`(channel\s+\S+|<#\d+>|\d{15,}|#\S+)`;

const named = (id: string, name: string | null) => `<#${id}>${name ? ` (#${name})` : ""}`;

export const channelBuiltins: Builtin[] = [
  {
    words: ["blocked"],
    usage: "`blocked`: list blocked channels, which Herald ignores and stays out of",
    pattern: /^blocked(\s+channels)?$/i,
    run: (_, { store }) => {
      const list = store.blockedChannels();
      if (!list.length) return "No channels are blocked.";
      return `**Blocked channels** (Herald ignores commands there and won't read or act in them)\n${list.map((r) => named(r.channel_id, r.name)).join("\n")}`;
    },
  },
  {
    words: ["block"],
    usage: "`block #channel`: block a channel or category",
    pattern: new RegExp(`^block\\s+${CHANNEL}$`, "i"),
    monarchOnly: true,
    run: (m, env) => {
      const channel = env.findChannel(m[1]!.replace(/^channel\s+/i, ""));
      if (typeof channel === "string") return channel;
      if (!env.store.blockChannel(channel.id, channel.name)) return `${named(channel.id, channel.name)} is already blocked.`;
      return `Blocked ${named(channel.id, channel.name)}. Herald will ignore commands there and won't read or act in it, its threads included (or, for a category, its channels).`;
    },
  },
  {
    words: ["unblock"],
    usage: "`unblock #channel`: unblock it again",
    pattern: new RegExp(`^unblock\\s+${CHANNEL}$`, "i"),
    monarchOnly: true,
    run: (m, env) => {
      const channel = env.findChannel(m[1]!.replace(/^channel\s+/i, ""));
      if (typeof channel === "string") return channel;
      if (!env.store.unblockChannel(channel.id)) return `${named(channel.id, channel.name)} wasn't blocked.`;
      return `Unblocked ${named(channel.id, channel.name)}.`;
    },
  },
];
