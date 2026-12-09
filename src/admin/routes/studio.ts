import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import { EFFORTS } from "../../config/index.ts";
import type { StudioKind, StudioSessionRow } from "../../db/index.ts";
import { orderStatus, shown, studioTurn, taskStatus } from "../ai/studio.ts";
import type {
  AdminEvent,
  StudioOrderResponse,
  StudioSessionDetail,
  StudioSessionHead,
  StudioSessionsResponse,
  StudioStartResponse,
  StudioTurnEvent,
} from "../api.ts";
import { codeSchema } from "../code.ts";
import { studioSessions } from "../queries.ts";
import { apiError, ndjson, param, route } from "../registry.ts";
import { createOrder, newOrder, updateOrder } from "./orders.ts";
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

/** A session's row, or the 404 saying there's none. */
function sessionOr404(herald: Herald, id: number): StudioSessionRow | Response {
  return herald.store.getStudioSession(id) ?? apiError("No such Studio session.", 404);
}

/** Whether a session is linked to the task or order it builds (its kind can't change then). */
const linked = (s: StudioSessionRow) => s.task_id !== null || s.order_name !== null;

/** How the turn's status line reads for each kind: how the task runs, or whether the order is saved with this code. */
const STATUS: Record<StudioKind, (herald: Herald, s: StudioSessionRow, draft: string, events: AdminEvent[]) => string | null> = {
  task: (herald, s, draft, events) => (s.task_id ? taskStatus(herald, events, s.task_id, draft) : null),
  order: (herald, s, draft) => (s.order_name ? orderStatus(herald, s.order_name, draft) : null),
};

/**
 * The Studio's sessions: one task or order being built with Claude each, kept with its draft and chat. The monarch's alone,
 * reads included (they hold drafts of code that may not run yet). Deleting a session never touches its task or order.
 */
export const studioRoutes = [
  route({
    method: "GET",
    path: "/api/studio/sessions",
    access: "monarch",
    query: z.object({ limit: param.limit(100, 30) }),
    run: ({ herald, query }): StudioSessionsResponse => studioSessions(herald.store.db, query.limit),
  }),
  route({
    method: "POST",
    path: "/api/studio/sessions",
    access: "monarch",
    body: z.object({ kind: z.enum(["task", "order"]).optional(), title: title.optional(), draft: codeSchema.optional() }),
    // A new task's (or order's): it acts where DM decrees do, until it's started (or, for an order, until told otherwise).
    run: ({ herald, body }): StudioSessionHead =>
      head(
        herald.store.createStudioSession({
          kind: body.kind,
          title: body.title ?? "",
          guildId: herald.homeGuild()?.id ?? null,
          draft: body.draft ?? "",
          base: null,
        }),
      ),
  }),
  route({
    method: "POST",
    path: "/api/studio/open",
    access: "monarch",
    body: z.union([z.object({ taskId: z.string().min(1).max(64) }), z.object({ orderName: z.string().min(1).max(64) })]),
    run: ({ herald, body }): StudioSessionHead | Response => {
      const { store } = herald;
      if ("orderName" in body) {
        const order = store.getOrder(body.orderName);
        if (!order) return apiError("No such order.", 404);
        const latest = store.latestStudioSession("order", order.name);
        if (latest) return head(latest);
        const { name, description, code } = order;
        const guildId = herald.homeGuild()?.id ?? null;
        return head(store.createStudioSession({ kind: "order", orderName: name, title: description, guildId, draft: code, base: code }));
      }
      const latest = store.latestStudioSession("task", body.taskId);
      if (latest) return head(latest);
      const task = store.getTask(body.taskId);
      if (!task) return apiError("No such task.", 404);
      const { id, description, guild_id, code } = task;
      return head(store.createStudioSession({ taskId: id, title: description, guildId: guild_id, draft: code, base: code }));
    },
  }),
  route({
    method: "GET",
    path: "/api/studio/sessions/:id",
    access: "monarch",
    run: ({ herald, params }): StudioSessionDetail | Response => {
      const row = sessionOr404(herald, idOf(params));
      if (row instanceof Response) return row;
      return { ...row, messages: herald.store.studioMessages(row.id).map(shown) };
    },
  }),
  route({
    method: "PATCH",
    path: "/api/studio/sessions/:id",
    access: "monarch",
    body: z
      .object({
        title: title.optional(),
        draft: codeSchema.optional(),
        base: codeSchema.nullable().optional(),
        kind: z.enum(["task", "order"]).optional(),
        taskId: z.string().min(1).max(64).nullable().optional(),
        guildId: z.string().min(1).max(64).nullable().optional(),
        model: z.string().trim().min(1).nullable().optional(),
        effort: z.enum(EFFORTS).nullable().optional(),
      })
      .refine((b) => Object.values(b).some((v) => v !== undefined), "Send something to change."),
    run: ({ herald, params, body }): StudioSessionHead | Response => {
      if (body.model && !choosable(herald, body.model)) return apiError(`${body.model} isn't one of the models Herald offers.`, 400);
      if (body.taskId && !herald.store.getTask(body.taskId)) return apiError("No such task.", 400);
      if (body.guildId && !herald.client.guilds.cache.has(body.guildId)) return apiError("Herald isn't in that server.", 400);
      const session = sessionOr404(herald, idOf(params));
      if (session instanceof Response) return session;
      if (body.kind && body.kind !== session.kind && linked(session)) {
        return apiError(`This session is linked to its ${session.kind}, so it can't build a ${body.kind} instead.`, 409);
      }
      if (body.taskId && (body.kind ?? session.kind) === "order")
        return apiError("This session builds an order, so it can't be linked to a task.", 409);
      herald.store.updateStudioSession(session.id, body);
      return head(herald.store.getStudioSession(session.id)!);
    },
  }),
  route({
    method: "POST",
    path: "/api/studio/sessions/:id/turn",
    access: "monarch",
    timeout: 0, // Claude may think a long while before the first word
    body: z.object({ instruction: z.string().trim().min(1).max(4000), code: codeSchema }),
    run: ({ herald, hub, params, body, req }) => {
      const session = sessionOr404(herald, idOf(params));
      if (session instanceof Response) return session;
      const status = STATUS[session.kind](herald, session, body.code, hub.recentEvents());
      if (turns.has(session.id)) return apiError("Claude is still answering in this session.", 409);
      const turn = new AbortController();
      turns.set(session.id, turn);
      return ndjson<StudioTurnEvent>(
        req,
        async (emit, signal) => {
          try {
            await studioTurn(herald, session, { ...body, status }, emit, signal);
          } finally {
            if (turns.get(session.id) === turn) turns.delete(session.id); // a newer turn's lock isn't this one's to release
          }
        },
        { ping: { type: "ping" }, stop: turn.signal },
      );
    },
  }),
  route({
    method: "POST",
    path: "/api/studio/sessions/:id/start",
    access: "monarch",
    body: newTask,
    // One step, so a session is never left unlinked from a task it started (which a second start would run again).
    run: async ({ herald, params, body }): Promise<StudioStartResponse | Response> => {
      const { store } = herald;
      const session = sessionOr404(herald, idOf(params));
      if (session instanceof Response) return session;
      if (session.kind !== "task") return apiError("This session builds an order: save it instead.", 409);
      const running = session.task_id !== null && store.getTask(session.task_id)?.status === "active";
      if (running || starting.has(session.id)) return apiError("This session's task is already running: update it instead.", 409);
      starting.add(session.id);
      try {
        const made = await createTask(herald, body);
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
    method: "POST",
    path: "/api/studio/sessions/:id/order",
    access: "monarch",
    body: newOrder,
    // One step, as a task's start is: saved and linked together, so the next save updates it rather than making another.
    run: ({ herald, params, body }): StudioOrderResponse | Response => {
      const { store } = herald;
      const session = sessionOr404(herald, idOf(params));
      if (session instanceof Response) return session;
      if (session.kind !== "order") return apiError("This session builds a task: start it instead.", 409);
      // Its own order, if it still exists, is updated under its own name; else (never saved, or since deleted) a new one is made.
      // (An order deleted and saved again elsewhere under the same name counts as its own still: an update keeps that one's
      // owner, so a courtier's stays a courtier's, but takes this session's code. The Code pane's "changed elsewhere" bar shows
      // the other code first, as the session's base no longer matches it.)
      const own = session.order_name && store.getOrder(session.order_name) ? session.order_name : null;
      if (own && body.name !== own) return apiError(`This session's order is "${own}": its name can't change here.`, 409);
      const order = own ? updateOrder(herald, own, body) : createOrder(herald, body);
      if (order instanceof Response) return order;
      store.updateStudioSession(session.id, { orderName: order.name, base: order.code, title: order.description });
      return { order, created: !own, session: head(store.getStudioSession(session.id)!) };
    },
  }),
  route({
    method: "DELETE",
    path: "/api/studio/sessions/:id",
    access: "monarch",
    // A turn under way stops first; it keeps nothing once its session is gone.
    run: ({ herald, params }) => {
      const id = idOf(params);
      turns.get(id)?.abort();
      return herald.store.deleteStudioSession(id) ? { deleted: true } : apiError("No such Studio session.", 404);
    },
  }),
];
