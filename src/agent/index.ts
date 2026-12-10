/** The decree agent: Claude, the system prompt, the context it's given and the tools it can call. */
export { describeContext, type IssuingTask } from "./context.ts";
export { inert } from "./fence.ts";
export { readMonarchPrompt, withMonarchPrompt } from "./monarch-prompt.ts";
export { BASE_PROMPT, CODE_DOCS, systemPrompt, TASK_DOCS } from "./prompt.ts";
export { describeApiError, fence, runAgent } from "./run.ts";
export type { AgentDeps, AgentSetup, AgentTool, ToolDef } from "./types.ts";
