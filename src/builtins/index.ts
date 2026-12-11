import { isMonarch } from "../court/index.ts";
import { oneLine } from "../util/text.ts";
import { channelBuiltins } from "./channels.ts";
import { costBuiltins } from "./cost.ts";
import { courtBuiltins } from "./court.ts";
import { decreeBuiltins } from "./decrees.ts";
import { helpBuiltin } from "./help.ts";
import { memoryBuiltins } from "./memory.ts";
import { statusBuiltins } from "./statuses.ts";
import { taskBuiltins } from "./tasks.ts";
import { type Builtin, type BuiltinEnv, type BuiltinReply, MONARCH_ONLY } from "./types.ts";

export type { Builtin, BuiltinEnv, BuiltinReply } from "./types.ts";

/**
 * Every built-in command, tried in order. To add one, write a Builtin (its usage, about, pattern
 * and run) in the module for its topic, or a new module listed here. The help text is derived
 * from this list.
 */
export const BUILTINS: Builtin[] = [
  helpBuiltin(() => BUILTINS),
  ...taskBuiltins,
  ...courtBuiltins,
  ...channelBuiltins,
  ...decreeBuiltins,
  ...statusBuiltins,
  ...memoryBuiltins,
  ...costBuiltins,
];

/**
 * Handles commands that bypass the AI. Returns null if `command` is a decree for the AI. Built-ins read a command on one
 * line (oneLine), so a pattern with an open-ended name between two \s+ (`add <name> to the court`, `remove …`) can't
 * backtrack over a long run of spaces anyone can type. Their patterns take \s+ between words, so it changes only such a
 * name: one spanning a line break is now the built-in's (it went to Claude as a decree before), and its runs of spaces
 * come as one.
 */
export async function handleBuiltin(command: string, env: BuiltinEnv): Promise<BuiltinReply | null> {
  const c = oneLine(command);
  for (const builtin of BUILTINS) {
    const match = c.match(builtin.pattern);
    if (!match) continue;
    // A bare word that's also a form they may use (a courtier's `code`, for `code <task id>`) says how, rather than refusing.
    if (builtin.monarchOnly && !isMonarch(env.requester)) return usageHint(c, env) ?? { text: MONARCH_ONLY };
    const reply = await builtin.run(match, env);
    if (reply === null) continue;
    return typeof reply === "string" ? { text: reply } : reply;
  }
  return usageHint(c, env);
}

/** The built-ins whose usage `command` is the first word of, alone ("stop": `stop <task id>` and `stop all`). */
function formsOf(command: string): Builtin[] {
  const word = command.toLowerCase();
  return BUILTINS.filter((b) => b.usage.split(" ")[0] === word && b.usage.includes(" "));
}

/**
 * The built-in that takes `command` as typed (on one line, as handleBuiltin reads it), whoever sends it: one whose pattern
 * matches it, or whose usage's first word it is, alone (usageHint), whether or not it then answers it (a word that only
 * looks like a task id goes on to Claude). Undefined for anything else. Such a command is never a task's (task.command),
 * from anyone, and no task may claim a phrase that is one (the TaskManager asks this): a task can't stand in for a
 * built-in, not even for people outside the court, who get none.
 */
export function builtinTaking(command: string): Builtin | undefined {
  const c = oneLine(command);
  return BUILTINS.find((b) => b.pattern.test(c)) ?? formsOf(c)[0];
}

/**
 * A built-in's first word alone ("stop", "forget"), which none of them matched: what follows it, from the usage of each
 * built-in it starts, rather than a paid decree that has nothing to act on. Those the requester can't use are left out,
 * and the monarch's refusal stands if that leaves none. Null for anything else, so it goes to Claude.
 */
function usageHint(command: string, env: BuiltinEnv): BuiltinReply | null {
  const forms = formsOf(command);
  if (!forms.length) return null;
  const usable = forms.filter((b) => !b.monarchOnly || isMonarch(env.requester));
  if (!usable.length) return { text: MONARCH_ONLY };
  return { text: `Usage: ${usable.map((b) => `\`${b.usage}\``).join(" or ")}` };
}
