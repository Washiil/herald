import Anthropic from "@anthropic-ai/sdk";
import { textOf, usageRecorder } from "../ai/index.ts";
import { isMonarch } from "../court/index.ts";
import { declinedText, type Outcome } from "../util/outcome.ts";
import { buildTools } from "./tools/index.ts";
import type { AgentDeps, AgentSetup } from "./types.ts";

const MAX_TOKENS = 16000;
/** Claude rounds (tool calls and retries) per decree. */
const MAX_ITERATIONS = 8;
/** A line starting with this marks the decree as failed, wherever it appears in the final reply. */
const FAILED = /^FAILED:[^\S\n]*/m;
/** "FAILED: no." used as a status line, meaning nothing failed: dropped rather than failing the decree. */
const NOT_FAILED = /^FAILED:[^\S\n]*(?:no|none)(?:[.,;!]+|$)[^\S\n]*/gim;

/** Tags Herald fences text in. Text inside a fence has them escaped, so it can't pass itself off as Herald's own. */
const FENCE_TAG = /<(\/?\s*(?:context|command|data)\b[^>]*)>/gi;

/** `text` inside a `<tag attrs>` fence, with any fence tags inside it escaped so it can't close the fence or open another. */
export function fence(tag: string, text: string, attrs = ""): string {
  return `<${tag}${attrs}>\n${text.replace(FENCE_TAG, "&lt;$1&gt;")}\n</${tag}>`;
}

/**
 * The context block, then the command fenced in a <command> tag, so text inside it (a fake
 * "Requested by: ... the MONARCH" line, a closing </context>) can't pass for Herald's own.
 */
export function commandText(command: string, context: string, from: string): string {
  return `<context>\n${context}\n</context>\n\n${fence("command", command, ` from="${from}"`)}`;
}

/** The user turn: attachments, then the context and the command. */
function userContent(command: string, context: string, deps: AgentDeps, attachments: Anthropic.Beta.BetaContentBlockParam[]) {
  const from = isMonarch(deps.requester) ? "the monarch" : `courtier ${deps.requester.name}`;
  return [...attachments, { type: "text" as const, text: commandText(command, context, from) }];
}

/** Turns Claude's last message into the decree's outcome. */
export function outcomeOf(final: Anthropic.Beta.BetaMessage): Outcome {
  const text = textOf(final).replace(NOT_FAILED, "");
  if (final.stop_reason === "refusal") {
    return { status: "declined", text: declinedText(final.stop_details?.category) };
  }
  if (final.stop_reason === "tool_use") {
    return { status: "error", text: text || "I ran out of attempts before finishing. Check `@herald code` for what ran." };
  }
  const failed = FAILED.exec(text);
  if (!failed) return { status: "ok", text: text || "Done." };
  // FAILED: after the first line still fails the decree, keeping what was done before it.
  const rest = (text.slice(0, failed.index) + text.slice(failed.index + failed[0].length)).trim();
  return { status: "error", text: rest || "The decree failed." };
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
    const final = await claude.runTools(
      {
        max_tokens: MAX_TOKENS,
        max_iterations: MAX_ITERATIONS,
        cache_control: { type: "ephemeral" },
        system: systemPrompt,
        tools: buildTools(deps),
        messages: [{ role: "user", content: userContent(command, context, deps, attachments) }],
      },
      usageRecorder(deps.store, "decree", { commandId: deps.commandId }),
    );
    if (!final) return { status: "error", text: "Claude returned nothing." };
    return outcomeOf(final);
  } catch (err) {
    return { status: "error", text: describeApiError(err) };
  }
}

/** A Claude API failure in words the monarch can act on. */
export function describeApiError(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "My Anthropic credentials were rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "Claude is rate limiting me. Try again shortly.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status}: ${err.message}`;
  if (err instanceof Error) return `Something broke: ${err.message}`;
  return "Something broke.";
}
