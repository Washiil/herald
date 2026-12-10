import { isMonarch } from "../../court/index.ts";
import type { AgentDeps, AgentTool, ToolDef } from "../types.ts";
import { runCodeTool } from "./code.ts";
import { manageCourtTool } from "./court.ts";
import { readDecreeCodeTool } from "./decrees.ts";
import { forgetTool, recallTool, rememberTool } from "./memory.ts";
import { reportTool } from "./report.ts";
import { cancelTaskTool, createTaskTool, readTaskTool, updateTaskTool } from "./tasks.ts";

/**
 * Every tool Claude can call during a decree, in the order it's offered. To add one, write a
 * ToolDef next to its peers, list it here, and describe it in the system prompt (agent/prompt.ts).
 */
const TOOLS: ToolDef[] = [
  runCodeTool,
  createTaskTool,
  readTaskTool,
  updateTaskTool,
  cancelTaskTool,
  rememberTool,
  forgetTool,
  recallTool,
  manageCourtTool,
  readDecreeCodeTool,
  reportTool,
];

/** Whether a tool is offered for this decree: courtiers don't get the monarch-only ones, nor a task's decree the typed-only ones. */
function offered(t: ToolDef, deps: AgentDeps): boolean {
  return (!t.monarchOnly || isMonarch(deps.requester)) && (!t.typedOnly || deps.issuedBy === null);
}

/** The tools offered for this decree (see offered). */
export function buildTools(deps: AgentDeps): AgentTool[] {
  return TOOLS.filter((t) => offered(t, deps)).map((t) => t.create(deps));
}
