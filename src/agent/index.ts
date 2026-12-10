/** The decree agent: Claude, the system prompt, the context it's given and the tools it can call. */

export { fence, inert } from "../util/fence.ts";
export { describeContext, type IssuingTask } from "./context.ts";
export { readMonarchPrompt, withMonarchPrompt } from "./monarch-prompt.ts";
export { BASE_PROMPT, CODE_DOCS, COURTIER_LIMITS, systemPrompt, TASK_DOCS } from "./prompt.ts";
export { describeApiError, runAgent } from "./run.ts";
export type { AgentDeps, AgentSetup, AgentTool, ToolDef } from "./types.ts";
