import type { AgentDeps } from "../types.ts";

/** Records a snippet on the decree (for `code` and `history`) and echoes it to the console. */
export function recordCode({ store, commandId }: AgentDeps, tool: string, description: string, code: string): void {
  store.appendCommandCode(commandId, { tool, description, code });
  console.log(`[cmd ${commandId}] ${tool}: ${description}\n${code}\n`);
}
