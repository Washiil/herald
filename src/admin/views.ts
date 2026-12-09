/** Turns rows into the shapes the API sends (see api.ts). */
import type { Herald } from "../bot/herald.ts";
import type { CommandRow, InboundRow, OrderRow, TaskRow } from "../db/index.ts";
import type { DecreeSummary, InboxMessage, OrderSummary, Person, Role, TaskSummary, UserSummary } from "./api.ts";
import type { UserFacts } from "./queries.ts";

/** Decrees without their code, with what each cost and who gave it. */
export function decreeSummaries(herald: Herald, rows: CommandRow[]): DecreeSummary[] {
  const costs = herald.store.commandCosts(rows.map((r) => r.id));
  const person = people(herald);
  return rows.map(({ code: _code, ...row }) => ({ ...row, cost: costs.get(row.id) ?? 0, by: person(row.user_id ?? herald.monarchId) }));
}

/** Tasks without code or state, with whether each is running (and failing), and their owner's name. */
export function taskSummaries(herald: Herald, rows: TaskRow[]): TaskSummary[] {
  const running = new Map(herald.tasks.list().map((t) => [t.id, t.failures ?? 0]));
  const person = people(herald);
  return rows.map(({ code: _code, state: _state, ...row }) => ({
    ...row,
    running: running.has(row.id),
    failures: running.get(row.id) ?? null,
    owner: person(row.owner_id ?? herald.monarchId),
    pulse: herald.tasks.pulse(row.id),
  }));
}

/** Orders without their code, with their owner (the monarch, for one saved without). */
export function orderSummaries(herald: Herald, rows: OrderRow[]): OrderSummary[] {
  const person = people(herald);
  return rows.map(({ code: _code, ...order }) => ({ ...order, owner: person(order.owner_id ?? herald.monarchId) }));
}

/** The name to show for a user: their court name, else the one they last wrote to Herald with, else Discord's cached username. */
export function nameOf(
  herald: Herald,
  userId: string,
  facts?: Pick<UserFacts, "courtier_name" | "seen_name">,
  /** A name Discord gave just now (at sign-in), better than the cache's when there's no other. */
  discordName?: string,
): string | null {
  const known = facts ?? {
    courtier_name: herald.store.getCourtier(userId)?.name ?? null,
    seen_name: herald.store.inbound({ userId, limit: 1 })[0]?.user_name ?? null,
  };
  const cached = herald.client.users.cache.get(userId);
  return known.courtier_name ?? known.seen_name ?? discordName ?? cached?.globalName ?? cached?.username ?? null;
}

/** Looks names up as nameOf does, each user once: a list names the same few people over and over. */
export function namer(herald: Herald): (userId: string) => string | null {
  const known = new Map<string, string | null>();
  return (userId) => {
    if (!known.has(userId)) known.set(userId, nameOf(herald, userId));
    return known.get(userId) ?? null;
  };
}

/** Looks people up for a list (name and picture), each once. */
export function people(herald: Herald): (userId: string) => Person {
  const name = namer(herald);
  return (id) => ({ id, name: name(id), avatar: avatarOf(herald, id) });
}

/** The channel an order cast from the admin panel is recorded in: no Discord channel has this id. */
export const PANEL_CHANNEL_ID = "admin-panel";

/** A channel's name from Discord's cache (the admin panel's, for a cast from there); DMs and channels Herald can't see have none. */
export function channelNameOf(herald: Herald, channelId: string): string | null {
  if (channelId === PANEL_CHANNEL_ID) return "admin panel";
  const channel = herald.client.channels.cache.get(channelId);
  return channel && "name" in channel && typeof channel.name === "string" ? channel.name : null;
}

/** Logged messages with their channel's name and who sent them, named as everywhere else (not as they signed that message). */
export function inboxMessages(herald: Herald, rows: InboundRow[]): InboxMessage[] {
  const person = people(herald);
  return rows.map((row) => ({ ...row, channelName: channelNameOf(herald, row.channel_id), from: person(row.user_id) }));
}

/** A user's Discord picture, if Discord's cache has them. */
export function avatarOf(herald: Herald, userId: string): string | null {
  return herald.client.users.cache.get(userId)?.displayAvatarURL({ size: 64 }) ?? null;
}

/** What someone is to Herald: the monarch, a courtier or anyone else. */
export function roleOf(herald: Herald, userId: string, inCourt = herald.store.isCourtier(userId)): Role {
  if (userId === herald.monarchId) return "monarch";
  return inCourt ? "courtier" : "stranger";
}

export function userSummary(herald: Herald, f: UserFacts): UserSummary {
  const role = roleOf(herald, f.id, f.courtier_name !== null);
  return {
    id: f.id,
    name: nameOf(herald, f.id, f),
    avatar: avatarOf(herald, f.id),
    role,
    courtSince: f.court_since,
    decrees: f.decrees,
    failedDecrees: f.failed,
    activeTasks: f.active_tasks,
    spend: f.spend,
    lastSeen: f.last_seen,
  };
}
