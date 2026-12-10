import type { BetaRunnableTool } from "@anthropic-ai/sdk/lib/tools/BetaRunnableTool";
import type { Claude } from "../ai/index.ts";
import type { Requester } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import type { HeraldCtx } from "../runtime/ctx.ts";
import type { TaskManager } from "../runtime/tasks/index.ts";

/** How decrees are sent to Claude: the connection (model and effort) and the full system prompt. */
export interface AgentSetup {
  claude: Claude;
  systemPrompt: string;
  /** The monarch's own instructions (prompt.md), already part of systemPrompt; kept apart for the panel's code copilot. */
  monarchPrompt: string;
}

/** Everything a decree's tools act on. */
export interface AgentDeps {
  /** The decree's ctx. Its code can change it, so the tools decide nothing by it (see guildId and requester). */
  ctx: HeraldCtx;
  /** Who gave the decree: frozen (see fixedRequester). */
  requester: Requester;
  /** The monarch's user id, from Herald's settings: notes about them are theirs alone (runtime/memory.ts). */
  monarchId: string;
  /** The server the decree acts on, as it was before any of its code ran: a task it creates belongs there. */
  guildId: string | null;
  store: Store;
  tasks: TaskManager<HeraldCtx>;
  commandId: number;
  /**
   * The task that issued this decree (ctx.decree), if one did: a task the decree creates or changes is then marked as
   * written by it, and can never issue decrees itself.
   */
  issuedBy: string | null;
}

// Each tool has its own input type, so the list holds them loosely, as the SDK's own tool runner does.
export type AgentTool = BetaRunnableTool<any>;

/** A tool Claude may call while carrying out a decree. */
export interface ToolDef {
  /** Only offered when the monarch gave the decree. buildTools is the one gate: Claude can't call a tool it wasn't offered. */
  monarchOnly?: boolean;
  /**
   * Only offered for a decree someone gave, never one a task issued (AgentDeps.issuedBy), whose text its code wrote: for
   * tools that act on what the person themselves said.
   */
  typedOnly?: boolean;
  create(deps: AgentDeps): AgentTool;
}
