import type { Guild } from "discord.js";

/** A channel picked by a command: its id, and its name if Herald can see it. */
export interface FoundChannel {
  id: string;
  name: string | null;
}

/** Resolves a channel mention, id or name to one channel, or explains why it couldn't. */
export type ChannelFinder = (query: string) => FoundChannel | string;

/** A channel id from a mention (`<#123>`) or a bare snowflake, else null. */
function idFrom(query: string): string | null {
  return query.match(/^<#(\d+)>$/)?.[1] ?? (/^\d{15,}$/.test(query) ? query : null);
}

/**
 * Finds a channel in `guild` by mention, id or exact name (`#general` or `general`, any case).
 * An id is accepted even if Herald can't see the channel, so it can be blocked ahead of time.
 */
export function resolveChannel(guild: Guild | null, query: string): FoundChannel | string {
  const q = query.trim();
  const id = idFrom(q);
  if (id) return { id, name: guild?.channels.cache.get(id)?.name ?? null };
  if (!guild) return "I'm not in a server I can look that channel up in. Use its #mention or id.";
  const name = q.replace(/^#/, "").toLowerCase();
  const matches = guild.channels.cache.filter((c) => c.name.toLowerCase() === name);
  if (!matches.size) return `I can't find a channel called #${name}.`;
  if (matches.size > 1) return `There are ${matches.size} channels called #${name}. Use its #mention or id.`;
  const channel = matches.first()!;
  return { id: channel.id, name: channel.name };
}
