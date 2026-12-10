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

/** The tools offered for this decree: courtiers don't get the monarch-only ones. */
export function buildTools(deps: AgentDeps): AgentTool[] {
  return TOOLS.filter((t) => !t.monarchOnly || isMonarch(deps.requester)).map((t) => t.create(deps));
}
