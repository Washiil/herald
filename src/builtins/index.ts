import { isMonarch } from "../court/index.ts";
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
 * Every built-in command, tried in order. To add one, write a Builtin (its usage line, pattern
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

/** Handles commands that bypass the AI. Returns null if `command` is a decree for the AI. */
export async function handleBuiltin(command: string, env: BuiltinEnv): Promise<BuiltinReply | null> {
  const c = command.trim();
  for (const builtin of BUILTINS) {
    const match = c.match(builtin.pattern);
    if (!match) continue;
    if (builtin.monarchOnly && !isMonarch(env.requester)) return { text: MONARCH_ONLY };
    const reply = await builtin.run(match, env);
    if (reply === null) continue;
    return typeof reply === "string" ? { text: reply } : reply;
  }
  return null;
}
