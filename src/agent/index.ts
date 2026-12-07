/** The decree agent: Claude, the system prompt, the context it's given and the tools it can call. */
export { describeContext } from "./context.ts";
export { readMonarchPrompt } from "./monarch-prompt.ts";
export { BASE_PROMPT, systemPrompt } from "./prompt.ts";
export { runAgent } from "./run.ts";
export { recordCode } from "./tools/record.ts";
export type { AgentDeps, AgentResult, AgentSetup, AgentTool, ToolDef } from "./types.ts";
