import type { Guild, GuildMember } from "discord.js";

/** Finds members matching a query; best matches first. */
export type MemberFinder = (query: string) => Promise<GuildMember[]>;

const MAX_MATCHES = 5;
const SCORE = { exact: 100, prefix: 60, contains: 40 } as const;

/** Every name a member goes by, lowercased: username, global name, nickname and display name. */
export function memberNames(m: GuildMember): string[] {
  return [m.user.username, m.user.globalName, m.nickname, m.displayName].filter((n): n is string => !!n).map((n) => n.toLowerCase());
}

/** A user id from a mention (`<@123>`, `<@!123>`) or a bare snowflake, else null. */
function idFrom(query: string): string | null {
  return query.match(/^<@!?(\d+)>$/)?.[1] ?? (/^\d{15,}$/.test(query) ? query : null);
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

/** Fuzzy member lookup by id, mention, username, global name or nickname. Best matches first. */
export async function findMember(guild: Guild, query: string): Promise<GuildMember[]> {
  const q = query.trim().toLowerCase().replace(/^@/, "");
  const id = idFrom(q);
  if (id) {
    const m = await guild.members.fetch(id).catch(() => null);
    return m ? [m] : [];
  }
  const members = await guild.members.fetch();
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
  const candidates = await find(q);
  if (!candidates.length) return `I can't find anyone called "${q}".`;
  if (candidates.length === 1) return candidates[0]!;
  const lower = q.toLowerCase();
  const exact = candidates.filter((m) => memberNames(m).includes(lower));
  if (exact.length === 1) return exact[0]!;
  const options = candidates.slice(0, 3).map((m) => `${m.displayName} (@${m.user.username})`);
  return `"${q}" could be ${options.join(", ")}. Mention them or use their exact username.`;
}
