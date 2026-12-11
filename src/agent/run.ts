import Anthropic from "@anthropic-ai/sdk";
import { type AfterMessage, textOf, usageRecorder } from "../ai/index.ts";
import { isMonarch } from "../court/index.ts";
import { attr, fence } from "../util/fence.ts";
import { workLogger } from "../util/log.ts";
import { declinedText, type EndStatus, type Outcome } from "../util/outcome.ts";
import { buildTools } from "./tools/index.ts";
import { type Report, reportIn } from "./tools/report.ts";
import type { AgentDeps, AgentSetup } from "./types.ts";

type Message = Anthropic.Beta.BetaMessage;

const MAX_TOKENS = 16000;
/** Claude rounds (tool calls and retries) per decree. */
const MAX_ITERATIONS = 8;
/** What Claude is told, once, when it ends its turn without reporting (with thinking on, it can't be forced to call report). */
const NUDGE = "Call report to say how this decree ended.";
/** What a decree that ran out of rounds before reporting says. */
const RAN_OUT = "I ran out of attempts before finishing.";
/** How a decree ends for each status Claude reports. */
const ENDS: Record<Report["status"], EndStatus> = { done: "ok", failed: "error", declined: "declined" };

/**
 * The context block, then the command fenced in a <command> tag, so text inside it (a fake
 * "Requested by: ... the MONARCH" line, a closing </context>) can't pass for Herald's own. Who it's from holds a name
 * someone chose, so it goes in as an attribute (attr): a name can't close the tag either.
 */
export function commandText(command: string, context: string, from: string): string {
  return `<context>\n${context}\n</context>\n\n${fence("command", command, attr("from", from))}`;
}

/** The user turn: attachments, then the context and the command. */
function userContent(command: string, context: string, deps: AgentDeps, attachments: Anthropic.Beta.BetaContentBlockParam[]) {
  const from = isMonarch(deps.requester) ? "the monarch" : `courtier ${deps.requester.name}`;
  return [...attachments, { type: "text" as const, text: commandText(command, context, from) }];
}

/**
 * RAN_OUT as whoever gave decree `commandId` is told it: the monarch, whose `code` built-in shows a decree's code, is
 * pointed at this one's; a courtier can't see it, so isn't.
 */
function ranOutText({ requester, commandId }: Pick<AgentDeps, "requester" | "commandId">): string {
  return isMonarch(requester) ? `${RAN_OUT} \`code ${commandId}\` shows what ran.` : RAN_OUT;
}

/**
 * How a decree ended, from Claude's messages: a refusal declines it; otherwise the last report says, even one made next
 * to other tool calls in the last round. With no report, running out of rounds fails it (saying `ranOut`), and anything
 * else counts as done (with a warning, as Claude should always report), noted with what Claude said when it first ended
 * its turn (before any reminder, which it may have answered with an apology).
 */
export function outcomeOf(messages: Message[], ranOut = RAN_OUT): Outcome {
  const final = messages.at(-1);
  if (!final) return { status: "error", text: "Claude returned nothing." };
  if (final.stop_reason === "refusal") return { status: "declined", text: declinedText(final.stop_details?.category) };
  const report = messages.map(reportIn).findLast((r) => r !== undefined);
  if (report) return { status: ENDS[report.status], text: report.note };
  if (final.stop_reason === "tool_use") {
    return { status: "error", text: ranOut };
  }
  workLogger().warn("Claude ended the decree without reporting how it went; counting it as done.");
  const firstEnd = messages.find((m) => m.stop_reason === "end_turn") ?? final;
  return { status: "ok", text: textOf(firstEnd) || textOf(final) || "Done." };
}

/**
 * Whether Claude had finished before the run stopped: it had reported, or it had ended its turn (so all that was left
 * was the reminder to report, or the round after a report made next to other calls).
 */
function finished(messages: Message[]): boolean {
  return messages.at(-1)?.stop_reason === "end_turn" || messages.some((m) => reportIn(m));
}

/** Whether `message` makes a valid report and no other tool call, so nothing is left to run. */
function reportsAlone(message: Message): boolean {
  return message.content.filter((b) => b.type === "tool_use").length === 1 && reportIn(message) !== undefined;
}

/**
 * What follows each of Claude's messages, each kept in `messages`: the decree stops once Claude reports with nothing
 * else to run, and if Claude ends its turn without having reported, it's reminded once.
 */
function watchReports(messages: Message[]): AfterMessage {
  let nudged = false;
  return (message) => {
    messages.push(message);
    if (reportsAlone(message)) return "stop";
    if (message.stop_reason !== "end_turn" || nudged || messages.some((m) => reportIn(m))) return;
    nudged = true;
    return { role: "user", content: NUDGE };
  };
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
  const messages: Message[] = [];
  const signal =
    deps.requester.role === "courtier" && deps.store.isCourtier(deps.requester.id)
      ? deps.store.appointmentSignal(deps.requester.id)
      : undefined;
  try {
    await claude.runTools(
      {
        max_tokens: MAX_TOKENS,
        max_iterations: MAX_ITERATIONS,
        cache_control: { type: "ephemeral" },
        system: systemPrompt,
        tools: buildTools(deps),
        messages: [{ role: "user", content: userContent(command, context, deps, attachments) }],
      },
      { signal, onUsage: usageRecorder(deps.store, "decree", { commandId: deps.commandId }), after: watchReports(messages) },
    );
    return outcomeOf(messages, ranOutText(deps));
  } catch (err) {
    // A failed round after Claude had finished doesn't undo the decree.
    if (finished(messages)) return outcomeOf(messages, ranOutText(deps));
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
