/** The decree agent: Claude, the system prompt, the context it's given and the tools it can call. */
export { describeContext } from "./context.ts";
export { readMonarchPrompt, withMonarchPrompt } from "./monarch-prompt.ts";
export { BASE_PROMPT, CODE_DOCS, ORDER_DOCS, systemPrompt, TASK_DOCS } from "./prompt.ts";
export { describeApiError, fence, runAgent } from "./run.ts";
export { recordCode } from "./tools/record.ts";
export type { AgentDeps, AgentSetup, AgentTool, ToolDef } from "./types.ts";
