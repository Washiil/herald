/** The decree agent: Claude, the system prompt, the context it's given and the tools it can call. */
export { describeContext } from "./context.ts";
export { MONARCH_PROMPT, SYSTEM_PROMPT } from "./prompt.ts";
export { runAgent } from "./run.ts";
export type { AgentDeps, AgentResult, AgentTool, ToolDef } from "./types.ts";
