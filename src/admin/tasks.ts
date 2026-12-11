/** Tasks as the panel makes and looks them up: the routes' shared pieces (the Studio starts tasks, the task routes change them). */
import { z } from "zod";
import type { Herald } from "../bot/herald.ts";
import { ownerIdOf, type Requester } from "../court/index.ts";
import type { TaskRow } from "../db/index.ts";
import { formatResult } from "../runtime/sandbox.ts";
import type { StudioStartRequest, StudioStartResponse } from "./api.ts";
import { codeRefusal, codeSchema } from "./code.ts";
import { inCourt } from "./court.ts";
import { apiError, takes } from "./registry.ts";

/** A task's name, as tasks take it (a Studio session's may still be empty). */
export const taskName = z.string().trim().max(200);

/** A task's id, in a path or a body. */
export const taskId = z.string().min(1).max(64);

/** What a new task is made from. */
export const newTask = takes<StudioStartRequest>()(
  z.object({ code: codeSchema, description: taskName.min(1), guildId: z.string().max(64).optional() }),
);

/** The answer for a task id that names none: 404, or 400 where the id came in a body that's otherwise fine to act on. */
export const noSuchTask = (status: 400 | 404 = 404) => apiError("No such task.", status);

/** Task `id`'s row, or the 404 saying there's none. */
export function taskOr404(herald: Herald, id: string): TaskRow | Response {
  return herald.store.getTask(id) ?? noSuchTask();
}

/** A new task as the panel made it: its id, how its setup went, and the server it went in (null if Herald is in none). */
type CreatedTask = { id: string; outcome: StudioStartResponse["outcome"]; result: string; guildId: string | null };

/** Why nothing lasting was made for a courtier dismissed while it was being made (or before, for a session of theirs). */
const DISMISSED = "The task's owner is no longer in the court, so it wasn't started.";

/**
 * Makes a task of `owner`'s as a decree would (TaskManager.create), in `guildId`'s server (else the home one): it runs as
 * its row names its owner, now and after every restart, never as whoever is signed in. `writtenByTask` carries the mark of
 * code a task's decree wrote. The refusal, if it can't: also if a courtier owner left the court meanwhile (a task already
 * being set up is then cancelled, as dismissing them would have).
 */
export async function createTask(
  herald: Herald,
  { code, description, guildId }: z.infer<typeof newTask>,
  owner: Requester,
  writtenByTask: string | null = null,
): Promise<CreatedTask | Response> {
  const refused = codeRefusal(code);
  if (refused) return refused;
  const guild = guildId === undefined ? herald.homeGuild() : herald.client.guilds.cache.get(guildId);
  if (guildId !== undefined && !guild) return apiError("Herald isn't in that server.", 400);
  const ctx = await herald.buildCtx({ requester: owner, guild: guild ?? null, channel: null });
  if (!inCourt(herald, owner)) return apiError(DISMISSED, 409);
  const ownerId = ownerIdOf(owner);
  const guildOf = guild?.id ?? null;
  const { id, result } = await herald.tasks.create({ description, code, commandId: null, ctx, ownerId, guildId: guildOf, writtenByTask });
  if (!inCourt(herald, owner)) {
    herald.tasks.cancel(id); // dismissing them cancels their active tasks, but this one may not have been saved as active yet
    return apiError(DISMISSED, 409);
  }
  const outcome = !result.ok ? "failed" : herald.tasks.has(id) ? "running" : "finished";
  return { id, outcome, result: formatResult(result), guildId: guildOf };
}
