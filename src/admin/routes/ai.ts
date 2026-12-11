import { z } from "zod";
import { askData } from "../ai/ask.ts";
import { copilot } from "../ai/copilot.ts";
import { AI_TIMEOUT_SECONDS, answering } from "../ai/shared.ts";
import { decreeEvidence, taskEvidence, triage } from "../ai/triage.ts";
import type { AskRequest, CopilotRequest } from "../api.ts";
import { codeSchema } from "../code.ts";
import { changeRefusal, requesterOf } from "../court.ts";
import { apiError, route, takes } from "../registry.ts";
import { noSuchTask, taskId, taskOr404 } from "../tasks.ts";

const instruction = z.string().trim().max(4000);
/** How many earlier turns of an Ask conversation Claude is shown, and how much of each answer. */
const ASK_HISTORY = 8;
const ASK_ANSWER_CHARS = 4000;

/**
 * The AI features, open to the court on Herald's own model, each request's spend charged to whoever asked. They only answer
 * or propose: anything they suggest is applied through the editing routes, by whoever may. A courtier may ask about anything
 * they can read (but the Studio's sessions, see askData), have any task explained, and triage any failure, but have changes
 * proposed only for their own tasks, as they couldn't apply them to anyone else's.
 */
export const aiRoutes = [
  route({
    method: "POST",
    path: "/api/ai/ask",
    access: "court",
    timeout: AI_TIMEOUT_SECONDS,
    body: takes<AskRequest>()(
      z.object({
        question: instruction.min(1),
        history: z
          .array(z.object({ question: instruction.min(1), answer: z.string().transform((a) => a.slice(0, ASK_ANSWER_CHARS)) }))
          .max(ASK_HISTORY)
          .default([]),
      }),
    ),
    // The request's signal: if the panel cancels (or goes away), Claude stops too, and so does the bill.
    run: (services) =>
      answering(() =>
        askData(services, requesterOf(services.herald, services.user), services.body.question, services.body.history, services.req.signal),
      ),
  }),
  route({
    method: "POST",
    path: "/api/ai/code",
    access: "court",
    timeout: AI_TIMEOUT_SECONDS,
    body: takes<CopilotRequest>()(
      z.object({
        taskId,
        instruction,
        mode: z.enum(["change", "explain"]),
        code: codeSchema.optional(),
      }),
    ),
    run: ({ herald, body, req, user }) => {
      const asker = requesterOf(herald, user);
      if (body.mode === "change" && !body.instruction) return apiError("Say what to change.", 400);
      const notYours = body.mode === "change" ? changeRefusal(herald, body.taskId, asker) : null;
      if (notYours) return notYours;
      const task = taskOr404(herald, body.taskId);
      if (task instanceof Response) return task;
      // The editor's code (saved or not), else the task's stored code.
      return answering(() => copilot(herald, asker, body, body.code ?? task.code, req.signal));
    },
  }),
  route({
    method: "POST",
    path: "/api/ai/triage",
    access: "court",
    timeout: AI_TIMEOUT_SECONDS,
    body: z.union([z.object({ commandId: z.number().int().positive() }), z.object({ taskId: z.string().min(1) })]),
    run: ({ herald, hub, body, req, user }) => {
      const gathered = "commandId" in body ? decreeEvidence(herald, body.commandId) : taskEvidence(herald, hub, body.taskId);
      if (gathered === null) return "commandId" in body ? apiError("No such decree.", 404) : noSuchTask();
      return answering(() => triage(herald, user.id, gathered, req.signal));
    },
  }),
];
