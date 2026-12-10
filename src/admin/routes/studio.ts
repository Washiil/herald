import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { EFFORTS } from "../../config/index.ts";
import { isCourtier, ownerIdOf, type Requester } from "../../court/index.ts";
import type { StudioKind, StudioSessionRow } from "../../db/index.ts";
import { shown, studioTurn, taskStatus } from "../ai/studio.ts";
import type {
  AdminEvent,
  StudioSessionDetail,
  StudioSessionHead,
  StudioSessionsResponse,
  StudioStartResponse,
  StudioTurnEvent,
} from "../api.ts";
import { codeSchema } from "../code.ts";
import { changeRefusal, linkRefusal, mayTouchSession, requesterOf, sessionOwner, startOwner } from "../court.ts";
import { studioSessions } from "../queries.ts";
import { apiError, ndjson, param, route } from "../registry.ts";
import { people } from "../views.ts";
import { choosable } from "./settings.ts";
import { createTask, newTask } from "./tasks.ts";

/** A task's name, as tasks take it. */
const title = z.string().trim().max(200);
/** A session's id in the path. */
const idOf = (params: Record<string, string>) => Number(params.id);

/** A session without its code (its draft and base). */
const head = ({ draft: _draft, base: _base, ...rest }: StudioSessionRow): StudioSessionHead => rest;

/** Sessions whose task is being started: one start at a time each. */
const starting = new Set<number>();

/** The turn under way in each session (one at a time), to stop it if the session is deleted. */
const turns = new Map<number, AbortController>();

/**
 * A session's row, if `requester` may touch it (the monarch any, a courtier their own); else the 404 saying there's none, as
 * someone else's is to a courtier, so its id gives nothing away.
 */
function sessionOr404(herald: Herald, id: number, requester: Requester): StudioSessionRow | Response {
  const session = herald.store.getStudioSession(id);
  return session && mayTouchSession(session, requester) ? session : apiError("No such Studio session.", 404);
}

/** Why a session's model or effort can't be chosen: a courtier's always asks with Herald's own. */
const LOCKED_MODEL = "A courtier's Studio session asks Claude with Herald's own model and effort; they can't be chosen for it.";

/** How the turn's status line reads for each kind: how the task runs. */
const STATUS: Record<StudioKind, (herald: Herald, s: StudioSessionRow, draft: string, events: AdminEvent[]) => string | null> = {
  task: (herald, s, draft, events) => (s.task_id ? taskStatus(herald, events, s.task_id, draft) : null),
};

/**
 * The Studio's sessions: one task being built with Claude each, kept with its draft and chat, and whose it is. The court
 * uses it: a courtier sees and touches only their own sessions (they hold drafts of code that may not run yet, and chats),
 * the monarch everyone's. A session acts for its owner whoever is at it: the tasks it starts and links to are theirs, and a
 * courtier's asks Claude with Herald's own model and effort, as a courtier. Deleting a session never touches its task.
 */
export const studioRoutes = [
  route({
    method: "GET",
    path: "/api/studio/sessions",
    access: "court",
    query: z.object({ limit: param.limit(100, 30) }),
    run: ({ herald, query, user }): StudioSessionsResponse => {
      const requester = requesterOf(herald, user!);
      const person = people(herald);
      const listed = studioSessions(herald.store.db, query.limit, isCourtier(requester) ? requester.id : undefined);
      return listed.map((s) => ({ ...s, owner: person(s.user_id ?? herald.monarchId) }));
    },
  }),
  route({
    method: "POST",
    path: "/api/studio/sessions",
    access: "court",
    body: z.object({ title: title.optional(), draft: codeSchema.optional() }),
    // A new task's, the signed-in person's: it acts where DM decrees do, until it's started.
    run: ({ herald, body, user }): StudioSessionHead =>
      head(
        herald.store.createStudioSession({
          title: body.title ?? "",
          guildId: herald.homeGuild()?.id ?? null,
          draft: body.draft ?? "",
          base: null,
          userId: ownerIdOf(requesterOf(herald, user!)),
        }),
      ),
  }),
  route({
    method: "POST",
    path: "/api/studio/open",
    access: "court",
    body: z.object({ taskId: z.string().min(1).max(64) }),
    // The signed-in person's own session on the task: a courtier may open only their own tasks (others' stay to read on
    // their pages), and nobody resumes someone else's chat this way.
    run: ({ herald, body, user }): StudioSessionHead | Response => {
      const { store } = herald;
      const requester = requesterOf(herald, user!);
      const notYours = changeRefusal(herald, body.taskId, requester);
      if (notYours) return notYours;
      const userId = ownerIdOf(requester);
      const latest = store.latestStudioSession(body.taskId, userId);
      if (latest) return head(latest);
      const task = store.getTask(body.taskId);
      if (!task) return apiError("No such task.", 404);
      const { id, description, guild_id, code } = task;
      return head(store.createStudioSession({ taskId: id, title: description, guildId: guild_id, draft: code, base: code, userId }));
    },
  }),
  route({
    method: "GET",
    path: "/api/studio/sessions/:id",
    access: "court",
    run: ({ herald, params, user }): StudioSessionDetail | Response => {
      const row = sessionOr404(herald, idOf(params), requesterOf(herald, user!));
      if (row instanceof Response) return row;
      const owner = people(herald)(row.user_id ?? herald.monarchId);
      return { ...row, owner, messages: herald.store.studioMessages(row.id).map(shown) };
    },
  }),
  route({
    method: "PATCH",
    path: "/api/studio/sessions/:id",
    access: "court",
    body: z
      .object({
        title: title.optional(),
        draft: codeSchema.optional(),
        base: codeSchema.nullable().optional(),
        taskId: z.string().min(1).max(64).nullable().optional(),
        guildId: z.string().min(1).max(64).nullable().optional(),
        model: z.string().trim().min(1).nullable().optional(),
        effort: z.enum(EFFORTS).nullable().optional(),
      })
      .refine((b) => Object.values(b).some((v) => v !== undefined), "Send something to change."),
    run: ({ herald, params, body, user }): StudioSessionHead | Response => {
      const session = sessionOr404(herald, idOf(params), requesterOf(herald, user!));
      if (session instanceof Response) return session;
      const owner = sessionOwner(herald, session);
      if (isCourtier(owner) && (body.model != null || body.effort != null)) return apiError(LOCKED_MODEL, 403);
      if (body.model && !choosable(herald, body.model)) return apiError(`${body.model} isn't one of the models Herald offers.`, 400);
      if (body.taskId && !herald.store.getTask(body.taskId)) return apiError("No such task.", 400);
      // Linked, it would update and start the task as its owner: only one the session's owner may change, and never away
      // from the courtier whose code it holds.
      const unlinkable = body.taskId === undefined ? null : linkRefusal(herald, session, body.taskId);
      if (unlinkable) return unlinkable;
      if (body.guildId && !herald.client.guilds.cache.has(body.guildId)) return apiError("Herald isn't in that server.", 400);
      if (!herald.store.updateStudioSession(session.id, body)) return apiError("No such Studio session.", 404);
      return head(herald.store.getStudioSession(session.id)!);
    },
  }),
  route({
    method: "POST",
    path: "/api/studio/sessions/:id/turn",
    access: "court",
    timeout: 0, // Claude may think a long while before the first word
    body: z.object({ instruction: z.string().trim().min(1).max(4000), code: codeSchema }),
    // A turn stops at its next ping once whoever asked is signed out (say, a courtier dismissed meanwhile), as the event
    // stream does: it keeps what it got, as a reply stopped part way.
    run: ({ herald, hub, auth, params, body, req, user }) => {
      const session = sessionOr404(herald, idOf(params), requesterOf(herald, user!));
      if (session instanceof Response) return session;
      const status = STATUS[session.kind](herald, session, body.code, hub.recentEvents());
      if (turns.has(session.id)) return apiError("Claude is still answering in this session.", 409);
      const turn = new AbortController();
      turns.set(session.id, turn);
      return ndjson<StudioTurnEvent>(
        req,
        async (emit, signal) => {
          try {
            await studioTurn(herald, session, { ...body, status, askedBy: user!.id }, emit, signal);
          } finally {
            if (turns.get(session.id) === turn) turns.delete(session.id); // a newer turn's lock isn't this one's to release
          }
        },
        { ping: { type: "ping" }, stop: turn.signal, alive: () => auth.sessionUser(req) !== null },
      );
    },
  }),
  route({
    method: "POST",
    path: "/api/studio/sessions/:id/start",
    access: "court",
    body: newTask,
    // One step, so a session is never left unlinked from a task it started (which a second start would run again). The task
    // is whoever's code it is (see startOwner), whoever starts it: a courtier's code never runs as the monarch for being
    // started by them, nor for being opened by them from the courtier's task.
    run: async ({ herald, params, body, user }): Promise<StudioStartResponse | Response> => {
      const { store } = herald;
      const session = sessionOr404(herald, idOf(params), requesterOf(herald, user!));
      if (session instanceof Response) return session;
      const running = session.task_id !== null && store.getTask(session.task_id)?.status === "active";
      if (running || starting.has(session.id)) return apiError("This session's task is already running: update it instead.", 409);
      const owner = startOwner(herald, session);
      if (!owner)
        return apiError(
          `The task this session was linked to (${session.task_id}) is gone, so whose code it holds can't be told: put it in a new session.`,
          409,
        );
      starting.add(session.id);
      try {
        const made = await createTask(herald, body, owner);
        if (made instanceof Response) return made;
        if (made.outcome === "failed")
          store.discardFailedTask(made.id); // nothing ran: a fixed draft starts a fresh one
        else store.updateStudioSession(session.id, { taskId: made.id, base: body.code, guildId: made.guildId, title: body.description });
        const after = store.getStudioSession(session.id);
        if (!after) return apiError("The session was deleted meanwhile.", 404);
        return { outcome: made.outcome, id: made.outcome === "failed" ? null : made.id, result: made.result, session: head(after) };
      } finally {
        starting.delete(session.id);
      }
    },
  }),
  route({
    method: "DELETE",
    path: "/api/studio/sessions/:id",
    access: "court",
    // A turn under way stops first; it keeps nothing once its session is gone.
    run: ({ herald, params, user }) => {
      const session = sessionOr404(herald, idOf(params), requesterOf(herald, user!));
      if (session instanceof Response) return session;
      turns.get(session.id)?.abort();
      return herald.store.deleteStudioSession(session.id) ? { deleted: true } : apiError("No such Studio session.", 404);
    },
  }),
];
