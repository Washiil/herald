import type { Collection, Guild, GuildMember } from "discord.js";
import { formatError } from "../util/errors.ts";
import { log } from "../util/log.ts";
import { userIdFrom } from "../util/snowflake.ts";

/** Finds members matching a query; best matches first. */
export type MemberFinder = (query: string) => Promise<GuildMember[]>;

const MAX_MATCHES = 5;
const SCORE = { exact: 100, prefix: 60, contains: 40 } as const;

/** Every name a member goes by, lowercased: username, global name, nickname and display name. */
export function memberNames(m: GuildMember): string[] {
  return [m.user.username, m.user.globalName, m.nickname, m.displayName].filter((n): n is string => !!n).map((n) => n.toLowerCase());
}

/** How well a member's names match a lowercased query: 0 if not at all. */
function matchScore(m: GuildMember, q: string): number {
  let score = 0;
  for (const n of memberNames(m)) {
    if (n === q) score = Math.max(score, SCORE.exact);
    else if (n.startsWith(q)) score = Math.max(score, SCORE.prefix);
    else if (n.includes(q)) score = Math.max(score, SCORE.contains);
  }
  return score;
}

/**
 * How long a full member fetch stays fresh. After one, the Server Members intent keeps the cache
 * current (joins, leaves, nickname changes), and Discord rate-limits repeated full fetches.
 */
export const FULL_FETCH_TTL_MS = 10 * 60_000;
const fullFetchedAt = new Map<string, number>();

/** Full fetches under way, by guild: callers that ask meanwhile share one instead of starting their own. */
const fetching = new Map<string, Promise<Collection<string, GuildMember>>>();

/**
 * Every member of `guild`. Fetches the full list at most once per FULL_FETCH_TTL_MS (one fetch at a time, shared by
 * whoever asks while it runs) and serves the cache in between, and falls back to the cache when Discord refuses the
 * fetch (usually a rate limit).
 */
export async function allMembers(guild: Guild, now = Date.now()): Promise<Collection<string, GuildMember>> {
  const last = fullFetchedAt.get(guild.id);
  if (last !== undefined && now - last < FULL_FETCH_TTL_MS) return guild.members.cache;
  const running = fetching.get(guild.id);
  if (running) return running;
  const fetch = (async () => {
    try {
      const members = await guild.members.fetch();
      fullFetchedAt.set(guild.id, now);
      return members;
    } catch (e) {
      log.warn(`Couldn't fetch every member of ${guild.id}, using the ${guild.members.cache.size} cached: ${formatError(e)}`);
      return guild.members.cache;
    } finally {
      fetching.delete(guild.id);
    }
  })();
  fetching.set(guild.id, fetch);
  return fetch;
}

/** Fuzzy member lookup by id, mention, username, global name or nickname. Best matches first; a blank query matches no one. */
export async function findMember(guild: Guild, query: string): Promise<GuildMember[]> {
  const q = query.trim().toLowerCase().replace(/^@/, "");
  if (!q) return [];
  const id = userIdFrom(q);
  if (id) {
    const m = await guild.members.fetch(id).catch(() => null);
    return m ? [m] : [];
  }
  const members = await allMembers(guild);
  const scored: { m: GuildMember; score: number }[] = [];
  for (const m of members.values()) {
    const score = matchScore(m, q);
    if (score) scored.push({ m, score });
  }
  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_MATCHES)
    .map((s) => s.m);
}

/** A finder for `guild`, or one that finds nobody when there's no guild. */
export function memberFinder(guild: Guild | null): MemberFinder {
  return (query) => (guild ? findMember(guild, query) : Promise.resolve([]));
}

/** Resolves a mention, id or name to exactly one member, or explains why it couldn't. */
export async function resolveMember(query: string, find: MemberFinder): Promise<GuildMember | string> {
  const q = query.trim().replace(/^@/, "");
  if (!q) return "Name someone: mention them, or give their id or name.";
  const candidates = await find(q);
  if (!candidates.length) return `I can't find anyone called "${q}".`;
  if (candidates.length === 1) return candidates[0]!;
  const lower = q.toLowerCase();
  const exact = candidates.filter((m) => memberNames(m).includes(lower));
  if (exact.length === 1) return exact[0]!;
  const options = candidates.slice(0, 3).map((m) => `${m.displayName} (@${m.user.username})`);
  return `"${q}" could be ${options.join(", ")}. Mention them or use their exact username.`;
}
