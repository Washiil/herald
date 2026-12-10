import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { appointCourtier, dismissCourtier } from "../../builtins/court.ts";
import { findMember } from "../../discord/members.ts";
import { isStatusName } from "../../runtime/statuses.ts";
import { isSnowflake, userIdFrom } from "../../util/snowflake.ts";
import type { CourtChange, MemberMatch, StatusCleared, UserDetail, UserHistory, UserStatus } from "../api.ts";
import { evenPage } from "../history.ts";
import { decreesOf, dmsOf, historyCounts, lastDays, messagesOf, spendByDay, tasksOf, userFacts } from "../queries.ts";
import { apiError, param, route } from "../registry.ts";
import { decreeSummaries, people, roleOf, taskSummaries, userSummary } from "../views.ts";

const MAX_USERS = 1000;
/** How many people a member search answers with. */
const MAX_MATCHES = 8;

/** A stretch of a user's history before `before` (ms), or their latest. */
function historyOf(herald: Herald, userId: string, before?: number): UserHistory {
  const { db } = herald.store;
  const page = evenPage(
    {
      messages: messagesOf(db, userId, RECENT, before),
      decrees: decreesOf(db, herald.monarchId, userId, RECENT, before),
      dms: dmsOf(db, userId, RECENT, before),
    },
    RECENT,
  );
  const { messages, decrees, dms } = page.lists;
  return { messages, dms, recentDecrees: decreeSummaries(herald, decrees), older: page.older };
}

/**
 * People matching a name, mention or id: members of the server Herald acts on first (best matches first), then
 * anyone Herald has heard from whose name matches and who wasn't already found.
 */
async function searchMembers(herald: Herald, query: string): Promise<MemberMatch[]> {
  const guild = herald.homeGuild();
  const members = guild ? await findMember(guild, query).catch(() => []) : [];
  const found: MemberMatch[] = members.map((m) => ({
    id: m.id,
    name: m.displayName,
    username: m.user.username,
    avatar: m.displayAvatarURL({ size: 64 }),
    role: roleOf(herald, m.id),
    bot: m.user.bot,
  }));
  const q = query.trim().replace(/^@/, "").toLowerCase();
  const id = userIdFrom(q);
  const known = userFacts(herald.store.db, herald.monarchId, { limit: MAX_USERS })
    .map((f) => userSummary(herald, f))
    .filter((u) => !found.some((m) => m.id === u.id) && (id ? u.id === id : u.name?.toLowerCase().includes(q)));
  const heardFrom = known.map((u) => ({ id: u.id, name: u.name ?? u.id, username: null, avatar: u.avatar, role: u.role, bot: false }));
  return [...found, ...heardFrom].slice(0, MAX_MATCHES);
}
/** The statuses on a user in every server, with the server's name and who set each. */
function statusesOf(herald: Herald, userId: string): UserStatus[] {
  const person = people(herald);
  return herald.statuses.ofUser(userId).map((s) => ({
    guildId: s.guild_id,
    guild: herald.client.guilds.cache.get(s.guild_id)?.name ?? null,
    name: s.name,
    since: s.set_at,
    until: s.expires_at,
    by: person(s.by_user),
    byTask: s.by_task,
  }));
}

/** How much of each list of a user's history a page of it reads. */
const RECENT = 50;
const CHART_DAYS = 30;

/** Everyone Herald has heard from, and the court. */
export const userRoutes = [
  route({
    method: "GET",
    path: "/api/users",
    query: z.object({ limit: param.limit(MAX_USERS, MAX_USERS) }),
    run: ({ herald, query }) => userFacts(herald.store.db, herald.monarchId, query).map((f) => userSummary(herald, f)),
  }),
  route({
    method: "GET",
    path: "/api/members",
    query: z.object({ q: z.string().trim().max(100).default("") }),
    run: ({ herald, query }): Promise<MemberMatch[]> | MemberMatch[] => (query.q ? searchMembers(herald, query.q) : []),
  }),
  route({
    method: "GET",
    path: "/api/users/:id",
    run: ({ herald, params: { id } }): UserDetail | Response => {
      const { store, monarchId } = herald;
      const [facts] = userFacts(store.db, monarchId, { userId: id, limit: 1 });
      if (!facts) return apiError("Herald has never heard from that user.", 404);
      return {
        ...userSummary(herald, facts),
        ...historyOf(herald, id),
        historyCounts: historyCounts(store.db, monarchId, id),
        tasks: taskSummaries(herald, tasksOf(store.db, monarchId, id, RECENT)),
        statuses: statusesOf(herald, id),
        spendByDay: spendByDay(store.db, monarchId, lastDays(CHART_DAYS), id),
      };
    },
  }),
  route({
    method: "GET",
    path: "/api/users/:id/history",
    query: z.object({ before: z.coerce.number().int().positive() }),
    run: ({ herald, params: { id }, query }): UserHistory => historyOf(herald, id, query.before),
  }),
  route({
    method: "POST",
    path: "/api/users/:id/court",
    body: z.object({ name: z.string().trim().min(1).max(100) }),
    run: ({ herald, params: { id }, body }): CourtChange | Response => {
      if (userIdFrom(id) !== id) return apiError("That isn't a Discord user id.", 400);
      const bot = herald.client.users.cache.get(id)?.bot ?? false;
      const appointed = appointCourtier(herald.store, herald.monarchId, { id, name: body.name, bot });
      if (typeof appointed === "string") return apiError(appointed, 400);
      return { inCourt: true, changed: appointed.changed };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/users/:id/statuses/:guild/:name",
    // A change, so the monarch's alone (the registry's default for anything but a read).
    run: ({ herald, params: { id, guild, name } }): StatusCleared | Response => {
      if (userIdFrom(id) !== id) return apiError("That isn't a Discord user id.", 400);
      if (!isSnowflake(guild!)) return apiError("That isn't a Discord server id.", 400);
      if (!isStatusName(name)) return apiError("That isn't a status's name.", 400);
      if (!herald.statuses.clear(guild!, id, name)) return apiError("They don't have that status there.", 404);
      return { cleared: true };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/users/:id/court",
    run: ({ herald, params: { id } }): CourtChange | Response => {
      if (id === herald.monarchId) return apiError("The monarch rules the court; they can't be removed from it.", 400);
      const cancelledTasks = dismissCourtier(herald, id);
      if (cancelledTasks === null) return apiError("They aren't in the court.", 404);
      return { inCourt: false, changed: true, cancelledTasks };
    },
  }),
];
