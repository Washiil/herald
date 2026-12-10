/** The code copilot: Claude proposes a change to a task's code, or explains it. Nothing is applied here. */
import { TASK_DOCS, withMonarchPrompt } from "../../agent/index.ts";
import { textOf } from "../../ai/index.ts";
import type { Herald } from "../../bot/herald.ts";
import { isCourtier, type Requester } from "../../court/index.ts";
import { fence } from "../../util/fence.ts";
import type { CopilotChange, CopilotExplanation, CopilotRequest } from "../api.ts";
import { codeDocs, courtierNote, readReply, TASK_SCOPE } from "./coding.ts";
import { meter, UnusableReplyError } from "./shared.ts";

const MAX_TOKENS = 16000;

/** The code a request is about: the editor's (saved or not), else the task's stored code. Null if there's no such task. */
export function codeFor(herald: Herald, { taskId, code }: Pick<CopilotRequest, "taskId" | "code">): string | null {
  const stored = herald.store.getTask(taskId)?.code;
  if (stored === undefined) return null;
  return code ?? stored;
}

/**
 * The copilot's instructions: how task code works, in the decree prompt's own words, then the monarch's standing
 * instructions (prompt.md), which hold for all code Herald's Claude writes, tasks included. A courtier changing their own
 * task is named, with the limits it runs under.
 */
function systemPrompt(herald: Herald, mode: CopilotRequest["mode"], asker: Requester): string {
  const courtier = isCourtier(asker);
  const job =
    mode === "change"
      ? `Change the code as ${courtier ? "they ask" : "the monarch asks"}. Reply with a short markdown summary of what you changed, then the complete new code in one \`\`\`js block, and nothing after it.`
      : "Explain what the code does, in markdown, briefly: what triggers it, what it does, what it keeps in state, and anything risky. Don't rewrite it.";
  const limits = mode === "change" && courtier ? `\n\n${courtierNote(asker.name)}` : "";
  const base = `You are the code copilot in the admin panel of Herald, a Discord bot. You work on the JavaScript of one task: ${TASK_SCOPE}. ${job}${limits}

${codeDocs(TASK_DOCS)}`;
  return withMonarchPrompt(base, herald.agent.monarchPrompt);
}

function userTurn(req: CopilotRequest, code: string): string {
  const ask =
    req.mode === "change"
      ? `Change it: ${req.instruction}`
      : req.instruction
        ? `Explain it, especially: ${req.instruction}`
        : "Explain it.";
  return `${fence("data", code, ` task="${req.taskId}"`)}\n\n${ask}`;
}

/**
 * Asks Claude, for `asker`, to change or explain `code`. A proposed change is checked like any code before it's saved, but
 * not applied. Its spend is charged to `asker`.
 */
export async function copilot(
  herald: Herald,
  asker: Requester,
  req: CopilotRequest,
  code: string,
  signal?: AbortSignal,
): Promise<CopilotChange | CopilotExplanation> {
  const spend = meter(herald.store, asker.id);
  const reply = textOf(
    await herald.agent.claude.create(
      { max_tokens: MAX_TOKENS, system: systemPrompt(herald, req.mode, asker), messages: [{ role: "user", content: userTurn(req, code) }] },
      { onUsage: spend.onUsage, signal },
    ),
  );
  if (req.mode === "explain") return { explanation: reply, ...spend.spent() };
  const { summary, code: proposed, problems } = readReply(reply);
  if (proposed === null) throw new UnusableReplyError("Claude didn't propose any code. Try rewording the instruction.");
  return { code: proposed, summary, problems, ...spend.spent() };
}
