/** The code copilot: Claude proposes a change to a task's or order's code, or explains it. Nothing is applied here. */
import { fence, withMonarchPrompt } from "../../agent/index.ts";
import { textOf } from "../../ai/index.ts";
import type { Herald } from "../../bot/herald.ts";
import type { CopilotChange, CopilotExplanation, CopilotRequest } from "../api.ts";
import { codeDocs, codeScope, readReply } from "./coding.ts";
import { meter, UnusableReplyError } from "./shared.ts";

const MAX_TOKENS = 16000;

/** The code a request is about: the editor's (saved or not), else the stored code. Null if there's no such task or order. */
export function codeFor(herald: Herald, { kind, id, code }: Pick<CopilotRequest, "kind" | "id" | "code">): string | null {
  const stored = kind === "task" ? herald.store.getTask(id)?.code : herald.store.getOrder(id)?.code;
  if (stored === undefined) return null;
  return code ?? stored;
}

/**
 * The copilot's instructions: how task or order code works, in the decree prompt's own words, then the
 * monarch's standing instructions (prompt.md), which hold for all code Herald's Claude writes, tasks and orders included.
 */
function systemPrompt(herald: Herald, { kind, mode }: Pick<CopilotRequest, "kind" | "mode">): string {
  const job =
    mode === "change"
      ? "Change the code as the monarch asks. Reply with a short markdown summary of what you changed, then the complete new code in one ```js block, and nothing after it."
      : "Explain what the code does, in markdown, briefly: what triggers it, what it does, what it keeps in state, and anything risky. Don't rewrite it.";
  const base = `You are the code copilot in the admin panel of Herald, a Discord bot. You work on the JavaScript of one ${kind}: ${codeScope(kind)}. ${job}

${codeDocs(kind)}`;
  return withMonarchPrompt(base, herald.agent.monarchPrompt ?? "");
}

function userTurn(req: CopilotRequest, code: string): string {
  const ask =
    req.mode === "change"
      ? `Change it: ${req.instruction}`
      : req.instruction
        ? `Explain it, especially: ${req.instruction}`
        : "Explain it.";
  return `${fence("data", code, ` ${req.kind}="${req.id}"`)}\n\n${ask}`;
}

/** Asks Claude to change or explain `code`. A proposed change is checked like any code before it's saved, but not applied. */
export async function copilot(
  herald: Herald,
  req: CopilotRequest,
  code: string,
  signal?: AbortSignal,
): Promise<CopilotChange | CopilotExplanation> {
  const spend = meter(herald.store);
  const reply = textOf(
    await herald.agent.claude.create(
      { max_tokens: MAX_TOKENS, system: systemPrompt(herald, req), messages: [{ role: "user", content: userTurn(req, code) }] },
      spend.onUsage,
      signal,
    ),
  );
  if (req.mode === "explain") return { explanation: reply, ...spend.spent() };
  const { summary, code: proposed, problems } = readReply(reply);
  if (proposed === null) throw new UnusableReplyError("Claude didn't propose any code. Try rewording the instruction.");
  return { code: proposed, summary, problems, ...spend.spent() };
}
