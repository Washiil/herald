import type Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import type { ToolDef } from "../types.ts";

const REPORT = "report";

const reportInput = z.object({
  status: z
    .enum(["done", "failed", "declined"])
    .describe("done: carried out. failed: the main intent couldn't be carried out. declined: refused by rule."),
  note: z
    .string()
    .trim()
    .min(1)
    .describe(
      "Done: a one-line note for the log. Failed or declined: why, in a few plain words, and anything done anyway; sent to the requester privately.",
    ),
});

/** How Claude says a decree ended. */
export type Report = z.infer<typeof reportInput>;

/**
 * How Claude says a decree ended, as its last step. The decree ends as soon as Claude reports with no other tool call
 * (see agent/run.ts), so `run` only answers a report made alongside other calls.
 */
export const reportTool: ToolDef = {
  create: () =>
    betaZodTool({
      name: REPORT,
      description:
        "Say how the decree ended: done, failed or declined, with a short note. Call it on its own as your very last step, once everything else has run.",
      inputSchema: reportInput,
      run: async () => "Noted.",
    }),
};

/** The last report call in `message`, if it has one and its input is valid. */
export function reportIn(message: Anthropic.Beta.BetaMessage): Report | undefined {
  const call = message.content.findLast((b) => b.type === "tool_use" && b.name === REPORT);
  if (call?.type !== "tool_use") return undefined;
  const parsed = reportInput.safeParse(call.input);
  return parsed.success ? parsed.data : undefined;
}
