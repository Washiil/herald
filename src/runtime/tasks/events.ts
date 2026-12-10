import * as discord from "discord.js";

/** The user an event argument is about, for the kinds that are about one user. */
function userOf(a: object): string | undefined {
  if (a instanceof discord.User || a instanceof discord.GuildMember || a instanceof discord.VoiceState) return a.id;
  if (a instanceof discord.Presence) return a.userId;
  return undefined;
}

/**
 * Whether `a` is a message Herald posted through a webhook of its own, as a persona: a webhook it knows (`ownsWebhook`),
 * or one made by its application (so posts from before a restart count too).
 */
function postedAsPersona(
  a: { webhookId?: unknown; applicationId?: unknown },
  botId: string,
  ownsWebhook: (id: string) => boolean,
): boolean {
  return typeof a.webhookId === "string" && (ownsWebhook(a.webhookId) || a.applicationId === botId);
}

/**
 * True if an event was caused by the bot itself (its own message, a persona's post, its reaction, member, voice or
 * presence update...).
 */
export function involvesBot(args: unknown[], botId: string | undefined, ownsWebhook: (id: string) => boolean = () => false): boolean {
  if (!botId) return false;
  return args.some((a) => {
    if (!a || typeof a !== "object") return false;
    if ((a as { author?: { id?: string } }).author?.id === botId) return true;
    if (postedAsPersona(a, botId, ownsWebhook)) return true;
    return userOf(a) === botId;
  });
}

type Loose = Record<string, any>;

/**
 * The servers an event argument belongs to: its own (a message, member, voice state, channel...), its message's (a
 * reaction), its poll's message or channel (a poll vote), or itself (a Guild).
 */
function guildsOf(arg: unknown): string[] {
  if (!arg || typeof arg !== "object") return [];
  const o = arg as Loose;
  const ids: unknown[] = [o.guildId, o.guild?.id, o.message?.guildId, o.poll?.message?.guildId, o.poll?.channel?.guildId];
  if (o instanceof discord.Guild) ids.push(o.id);
  return ids.filter((id): id is string => typeof id === "string");
}

/** The servers a client event's arguments belong to. */
export function guildsInEvent(args: unknown[]): string[] {
  return args.flatMap(guildsOf);
}

/**
 * Whether something of server `a` and something of server `b` (a task and an event, or a task list and a task) meet:
 * the same server, or either has none (so a task with none sees every server, and so does what comes from none).
 */
export function sharesServer(a: string | null | undefined, b: string | null | undefined): boolean {
  return !a || !b || a === b;
}

/**
 * True if an event belongs to other servers only, so a task scoped to `guildId` shouldn't see it.
 * Events with no server (DMs, the bot's own user) reach every task.
 */
export function fromOtherGuild(args: unknown[], guildId: string | null): boolean {
  if (!guildId) return false;
  const guilds = guildsInEvent(args);
  return guilds.length > 0 && !guilds.includes(guildId);
}
