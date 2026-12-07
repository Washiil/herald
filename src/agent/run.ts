import Anthropic from "@anthropic-ai/sdk";
import { anthropic, FALLBACK, textOf } from "../ai/ask.ts";
import { usageRecorder } from "../ai/usage.ts";
import { config } from "../config/index.ts";
import { isMonarch } from "../court/index.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";
import { buildTools } from "./tools/index.ts";
import type { AgentDeps, AgentResult } from "./types.ts";

const MAX_TOKENS = 16000;
/** Claude rounds (tool calls and retries) per decree. */
const MAX_ITERATIONS = 8;
/** A final reply starting with this marks the decree as failed. */
const FAILED = /^FAILED:\s*([\s\S]*)$/;

/** The user turn: attachments, the context block, then the command and who gave it. */
function userContent(command: string, context: string, deps: AgentDeps, attachments: Anthropic.Beta.BetaContentBlockParam[]) {
  const from = isMonarch(deps.requester) ? "the monarch" : `courtier ${deps.requester.name}`;
  return [...attachments, { type: "text" as const, text: `<context>\n${context}\n</context>\n\nCommand from ${from}: ${command}` }];
}

/** Turns Claude's last message into the decree's outcome. */
function outcomeOf(final: Anthropic.Beta.BetaMessage): AgentResult {
  const text = textOf(final);
  if (final.stop_reason === "refusal") {
    return { ok: false, text: `The herald declines this decree (${final.stop_details?.category ?? "policy"}).` };
  }
  if (final.stop_reason === "tool_use") {
    return { ok: false, text: text || "I ran out of attempts before finishing. Check `@herald code` for what ran." };
  }
  const failed = text.match(FAILED);
  if (failed) return { ok: false, text: failed[1]!.trim() || "The decree failed." };
  return { ok: true, text: text || "Done." };
}

/**
 * Runs a decree through Claude. `attachments` are extra content blocks (images, PDFs, text files)
 * placed before the command text.
 */
export async function runAgent(
  command: string,
  context: string,
  deps: AgentDeps,
  attachments: Anthropic.Beta.BetaContentBlockParam[] = [],
): Promise<AgentResult> {
  try {
    const runner = anthropic.beta.messages.toolRunner({
      ...FALLBACK,
      model: config.model,
      max_tokens: MAX_TOKENS,
      max_iterations: MAX_ITERATIONS,
      output_config: { effort: config.effort },
      cache_control: { type: "ephemeral" },
      system: SYSTEM_PROMPT,
      tools: buildTools(deps),
      messages: [{ role: "user", content: userContent(command, context, deps, attachments) }],
    });
    // Iterate rather than runUntilDone() so every turn's token usage gets recorded.
    const recordUsage = usageRecorder(deps.store, "decree", { commandId: deps.commandId });
    let final: Anthropic.Beta.BetaMessage | undefined;
    for await (const message of runner) {
      recordUsage(message.model, message.usage);
      final = message;
    }
    if (!final) return { ok: false, text: "Claude returned nothing." };
    return outcomeOf(final);
  } catch (err) {
    return { ok: false, text: describeApiError(err) };
  }
}

function describeApiError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "My Anthropic credentials were rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "Claude is rate limiting me. Try again shortly.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status}: ${err.message}`;
  if (err instanceof Error) return `Something broke: ${err.message}`;
  return "Something broke.";
}
