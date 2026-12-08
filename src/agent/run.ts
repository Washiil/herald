import Anthropic from "@anthropic-ai/sdk";
import { FALLBACK, textOf, usageRecorder } from "../ai/index.ts";
import { isMonarch } from "../court/index.ts";
import type { Outcome } from "../util/outcome.ts";
import { buildTools } from "./tools/index.ts";
import type { AgentDeps, AgentSetup } from "./types.ts";

const MAX_TOKENS = 16000;
/** Claude rounds (tool calls and retries) per decree. */
const MAX_ITERATIONS = 8;
/** A line starting with this marks the decree as failed, wherever it appears in the final reply. */
const FAILED = /^FAILED:[^\S\n]*/m;

/** Tags in a command's own text that could pass it off as Herald's context or a second command. */
const FENCE_TAG = /<(\/?\s*(?:context|command)\b[^>]*)>/gi;

/**
 * The context block, then the command fenced in a <command> tag, so text inside it (a fake
 * "Requested by: ... the MONARCH" line, a closing </context>) can't pass for Herald's own.
 */
export function commandText(command: string, context: string, from: string): string {
  const fenced = command.replace(FENCE_TAG, "&lt;$1&gt;");
  return `<context>\n${context}\n</context>\n\n<command from="${from}">\n${fenced}\n</command>`;
}

/** The user turn: attachments, then the context and the command. */
function userContent(command: string, context: string, deps: AgentDeps, attachments: Anthropic.Beta.BetaContentBlockParam[]) {
  const from = isMonarch(deps.requester) ? "the monarch" : `courtier ${deps.requester.name}`;
  return [...attachments, { type: "text" as const, text: commandText(command, context, from) }];
}

/** Turns Claude's last message into the decree's outcome. */
export function outcomeOf(final: Anthropic.Beta.BetaMessage): Outcome {
  const text = textOf(final);
  if (final.stop_reason === "refusal") {
    return { ok: false, text: `The herald declines this decree (${final.stop_details?.category ?? "policy"}).` };
  }
  if (final.stop_reason === "tool_use") {
    return { ok: false, text: text || "I ran out of attempts before finishing. Check `@herald code` for what ran." };
  }
  const failed = FAILED.exec(text);
  if (!failed) return { ok: true, text: text || "Done." };
  // FAILED: after the first line still fails the decree, keeping what was done before it.
  const rest = (text.slice(0, failed.index) + text.slice(failed.index + failed[0].length)).trim();
  return { ok: false, text: rest || "The decree failed." };
}

/**
 * Runs a decree through Claude. `attachments` are extra content blocks (images, PDFs, text files)
 * placed before the command text.
 */
export async function runAgent(
  { claude, systemPrompt }: AgentSetup,
  command: string,
  context: string,
  deps: AgentDeps,
  attachments: Anthropic.Beta.BetaContentBlockParam[] = [],
): Promise<Outcome> {
  try {
    const runner = claude.api.beta.messages.toolRunner({
      ...FALLBACK,
      model: claude.model,
      max_tokens: MAX_TOKENS,
      max_iterations: MAX_ITERATIONS,
      output_config: { effort: claude.effort },
      cache_control: { type: "ephemeral" },
      system: systemPrompt,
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
