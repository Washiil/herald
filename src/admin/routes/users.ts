import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { appointCourtier, dismissCourtier, grantedTo, POWERS } from "../../court/index.ts";
import type { NoteRow } from "../../db/index.ts";
import { findMember } from "../../discord/members.ts";
import { noteText, noteWithWords, saveNote } from "../../runtime/memory.ts";
import { isStatusName } from "../../runtime/statuses.ts";
import { logger } from "../../util/log.ts";
import { userIdFrom } from "../../util/snowflake.ts";
import type {
  AppointRequest,
  CourtChange,
  MemberMatch,
  NoteDeleted,
  NoteRequest,
  Person,
  PowersChange,
  PowersRequest,
  PowersResponse,
  StatusCleared,
  UserDetail,
  UserHistory,
  UserNote,
  UserStatus,
  UsersResponse,
} from "../api.ts";
import { evenPage } from "../history.ts";
import { decreesOf, dmsOf, historyCounts, knownPeople, lastDays, messagesOf, spendByDay, tasksOf, userFacts } from "../queries.ts";
import { apiError, param, pathParam, route, takes } from "../registry.ts";
import { decreeSummaries, knownPerson, people, roleOf, taskSummaries, userSummary } from "../views.ts";

/** The most people the users list (and a member search's pass over everyone Herald knows) reads. */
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
  const known = knownPeople(herald.store.db, herald.monarchId, MAX_USERS)
    .map((k) => knownPerson(herald, k))
    .filter((u) => !found.some((m) => m.id === u.id) && (id ? u.id === id : u.name?.toLowerCase().includes(q)));
  const heardFrom = known.map((u) => ({ ...u, name: u.name ?? u.id, username: null, bot: false }));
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

/** A user's routes: their id in the path. */
const userParam = pathParam.discordId("user");
const params = z.object({ id: userParam });
/** A note's routes: whose, and which. */
const noteParams = z.object({ id: userParam, note: pathParam.rowId("a note") });
/** What the panel sends as a note's words: checked as one saved by a decree is (noteText). */
const noteRequest = takes<NoteRequest>()(z.object({ text: z.string() }));

/** A note as the panel shows it, with who said it named. */
const userNote =
  (person: (userId: string) => Person) =>
  (n: NoteRow): UserNote => ({ id: n.id, text: n.text, at: n.at, by: person(n.by_user), commandId: n.command_id });

/** What Herald remembers about a user, the most recent first. */
function notesOf(herald: Herald, userId: string): UserNote[] {
  return herald.store.notesOf(userId).map(userNote(people(herald)));
}

/** Note `noteId` about user `id`, or the 404 saying they have none such. */
function noteAbout(herald: Herald, id: string, noteId: number): NoteRow | Response {
  const note = herald.store.getNote(noteId);
  return note?.user_id === id ? note : apiError("They have no such note.", 404);
}

/** The answer to a note whose words another of the person's notes holds already: one is enough. */
const keptAlready = (note: NoteRow) => apiError(`They have that note already (#${note.id}).`, 409);

/** How much of each list of a user's history a page of it reads. */
const RECENT = 50;
const CHART_DAYS = 30;

const log = logger("admin");

/** The registry's powers as the panel offers them, so a new one needs no change to the panel. */
const OFFERED: PowersResponse = {
  powers: POWERS.map(({ key, label, summary, about, warning }) => ({ key, label, summary, about, warning: warning ?? null })),
};
/** Powers by key, as the panel sends them: only keys the registry knows, at most one of each. */
const powerKeys = z.array(z.enum(POWERS.map((power) => power.key) as [string, ...string[]])).max(POWERS.length);
const powersRequest = takes<PowersRequest>()(z.object({ powers: powerKeys, seen: powerKeys }));

/** Whether `seen` holds exactly the powers in `now`, whatever its order. */
function sameKeys(now: string[], seen: string[]): boolean {
  const asSeen = new Set(seen);
  return now.length === asSeen.size && now.every((key) => asSeen.has(key));
}

/** Everyone Herald has heard from, and the court. */
export const userRoutes = [
  route({
    method: "GET",
    path: "/api/users",
    query: z.object({ limit: param.limit(MAX_USERS, MAX_USERS) }),
    // One more than asked for, to tell whether there were more.
    run: ({ herald, query: { limit } }): UsersResponse => {
      const facts = userFacts(herald.store.db, herald.monarchId, { limit: limit + 1 });
      return { users: facts.slice(0, limit).map((f) => userSummary(herald, f)), truncated: facts.length > limit };
    },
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
    params,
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
        notes: notesOf(herald, id),
        spendByDay: spendByDay(store.db, monarchId, lastDays(CHART_DAYS), id),
      };
    },
  }),
  route({
    method: "GET",
    path: "/api/users/:id/history",
    params,
    query: z.object({ before: z.coerce.number().int().positive() }),
    run: ({ herald, params: { id }, query }): UserHistory => historyOf(herald, id, query.before),
  }),
  route({
    method: "POST",
    path: "/api/users/:id/court",
    params,
    body: takes<AppointRequest>()(z.object({ name: z.string().trim().min(1).max(100) })),
    run: async ({ herald, params: { id }, body }): Promise<CourtChange | Response> => {
      const guild = herald.homeGuild();
      if (guild?.members?.fetch && !(await guild.members.fetch({ user: id, force: true }).catch(() => null)))
        return apiError("Membership could not be verified.", 400);
      const bot = herald.client.users.cache.get(id)?.bot ?? false;
      const appointed = appointCourtier(herald.store, herald.monarchId, { id, name: body.name, bot });
      if (typeof appointed === "string") return apiError(appointed, 400);
      return { inCourt: true, changed: appointed.changed };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/users/:id/statuses/:guild/:name",
    params: z.object({
      id: userParam,
      guild: pathParam.discordId("server"),
      name: z.string().refine(isStatusName, "must be a status's name"),
    }),
    // A change, so the monarch's alone (the registry's default for anything but a read).
    run: ({ herald, params: { id, guild, name } }): StatusCleared | Response => {
      if (!herald.statuses.clear(guild, id, name)) return apiError("They don't have that status there.", 404);
      return { cleared: true };
    },
  }),
  // Notes are changes too, so the monarch's alone (the registry's default); their words are checked as a decree's are.
  route({
    method: "POST",
    path: "/api/users/:id/notes",
    params,
    body: noteRequest,
    run: ({ herald, user, params: { id }, body }): UserNote | Response => {
      const text = noteText(body.text);
      if (!text.ok) return apiError(`Not saved: ${text.why}.`, 400);
      const saved = saveNote(herald.store, { about: id, text: text.text, by: user.id, commandId: null });
      if (!saved.fresh) return keptAlready(saved.note);
      return userNote(people(herald))(saved.note);
    },
  }),
  route({
    method: "PUT",
    path: "/api/users/:id/notes/:note",
    params: noteParams,
    body: noteRequest,
    run: ({ herald, user, params: { id, note: noteId }, body }): UserNote | Response => {
      const note = noteAbout(herald, id, noteId);
      if (note instanceof Response) return note;
      const text = noteText(body.text);
      if (!text.ok) return apiError(`Not saved: ${text.why}.`, 400);
      const same = noteWithWords(herald.store, id, text.text);
      if (same && same.id !== note.id) return keptAlready(same);
      // noteAbout has just found it, so it's there to rewrite.
      const edited = herald.store.rewriteNote(note.id, { text: text.text, at: Date.now(), byUser: user.id })!;
      return userNote(people(herald))(edited);
    },
  }),
  route({
    method: "DELETE",
    path: "/api/users/:id/notes/:note",
    params: noteParams,
    run: ({ herald, params: { id, note: noteId } }): NoteDeleted | Response => {
      const note = noteAbout(herald, id, noteId);
      if (note instanceof Response) return note;
      return { deleted: herald.store.deleteNote(note.id) };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/users/:id/court",
    params,
    run: ({ herald, params: { id } }): CourtChange | Response => {
      if (id === herald.monarchId) return apiError("The monarch rules the court; they can't be removed from it.", 400);
      const cancelledTasks = dismissCourtier(herald, id);
      if (cancelledTasks === null) return apiError("They aren't in the court.", 404);
      return { inCourt: false, changed: true, cancelledTasks };
    },
  }),
  route({
    method: "GET",
    path: "/api/powers",
    run: (): PowersResponse => OFFERED,
  }),
  // A change, so the monarch's alone (the registry's default): no courtier sets powers, their own included.
  route({
    method: "PUT",
    path: "/api/users/:id/powers",
    params,
    body: powersRequest,
    run: ({ herald, params: { id }, body }): PowersChange | Response => {
      if (!herald.store.isCourtier(id)) return apiError("They aren't in the court.", 404);
      const now = grantedTo(herald.store, id).map((power) => power.key);
      if (!sameKeys(now, body.seen))
        return apiError("Their powers changed since this page read them (in another tab, say): here they are now, to choose again.", 409);
      herald.store.setCourtierPowers(id, body.powers);
      const powers = grantedTo(herald.store, id).map((power) => power.key);
      log.info(`${herald.store.getCourtier(id)?.name ?? id}'s powers, set in the admin panel: ${powers.join(", ") || "none"}.`);
      return { powers };
    },
  }),
];
