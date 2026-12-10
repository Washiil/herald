import { z } from "zod";
import { askData } from "../ai/ask.ts";
import { codeFor, copilot } from "../ai/copilot.ts";
import { AI_TIMEOUT_SECONDS, answering } from "../ai/shared.ts";
import { decreeEvidence, taskEvidence, triage } from "../ai/triage.ts";
import { codeSchema } from "../code.ts";
import { requesterOf } from "../court.ts";
import { apiError, route } from "../registry.ts";

const instruction = z.string().trim().max(4000);
/** How many earlier turns of an Ask conversation Claude is shown, and how much of each answer. */
const ASK_HISTORY = 8;
const ASK_ANSWER_CHARS = 4000;

/** The AI features. They only answer or propose: anything they suggest is applied through the editing routes, by the monarch. */
export const aiRoutes = [
  route({
    method: "POST",
    path: "/api/ai/ask",
    timeout: AI_TIMEOUT_SECONDS,
    body: z.object({
      question: instruction.min(1),
      history: z
        .array(z.object({ question: instruction.min(1), answer: z.string().transform((a) => a.slice(0, ASK_ANSWER_CHARS)) }))
        .max(ASK_HISTORY)
        .default([]),
    }),
    // The request's signal: if the panel cancels (or goes away), Claude stops too, and so does the bill.
    run: (services) =>
      answering(() =>
        askData(services, requesterOf(services.herald, services.user!), services.body.question, services.body.history, services.req.signal),
      ),
  }),
  route({
    method: "POST",
    path: "/api/ai/code",
    timeout: AI_TIMEOUT_SECONDS,
    body: z.object({
      taskId: z.string().min(1),
      instruction,
      mode: z.enum(["change", "explain"]),
      code: codeSchema.optional(),
    }),
    run: ({ herald, body, req, user }) => {
      if (body.mode === "change" && !body.instruction) return apiError("Say what to change.", 400);
      const code = codeFor(herald, body);
      if (code === null) return apiError("No such task.", 404);
      return answering(() => copilot(herald, requesterOf(herald, user!), body, code, req.signal));
    },
  }),
  route({
    method: "POST",
    path: "/api/ai/triage",
    timeout: AI_TIMEOUT_SECONDS,
    body: z.union([z.object({ commandId: z.number().int().positive() }), z.object({ taskId: z.string().min(1) })]),
    run: ({ herald, hub, body, req, user }) => {
      const gathered = "commandId" in body ? decreeEvidence(herald, body.commandId) : taskEvidence(herald, hub, body.taskId);
      if (gathered === null) return apiError("commandId" in body ? "No such decree." : "No such task.", 404);
      return answering(() => triage(herald, user!.id, gathered, req.signal));
    },
  }),
];
