import * as discord from "discord.js";

/** The user an event argument is about, for the kinds that are about one user. */
function userOf(a: object): string | undefined {
  if (a instanceof discord.User || a instanceof discord.GuildMember || a instanceof discord.VoiceState) return a.id;
  if (a instanceof discord.Presence) return a.userId;
  return undefined;
}

/** True if an event was caused by the bot itself (its own message, reaction, member, voice or presence update...). */
export function involvesBot(args: unknown[], botId: string | undefined): boolean {
  if (!botId) return false;
  return args.some((a) => {
    if (!a || typeof a !== "object") return false;
    if ((a as { author?: { id?: string } }).author?.id === botId) return true;
    return userOf(a) === botId;
  });
}
