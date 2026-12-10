import type { Requester } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import type { ChannelFinder } from "../discord/channels.ts";
import type { MemberFinder } from "../discord/members.ts";
import type { Statuses } from "../runtime/statuses.ts";
import type { TaskManager } from "../runtime/tasks/index.ts";

export interface BuiltinReply {
  text: string;
  /** Long output is sent as a file attachment with this name instead of inline. */
  file?: { name: string; content: string };
}

export interface BuiltinEnv {
  store: Store;
  tasks: TaskManager;
  /** The statuses on members (ctx.status). */
  statuses: Statuses;
  requester: Requester;
  /** Fuzzy member lookup in the server Herald acts on. */
  findMember: MemberFinder;
  /** Channel lookup in the server Herald acts on. */
  findChannel: ChannelFinder;
  /** The server the command acts on (for a DM, the server DM decrees act on); task lists and history cover it. */
  guildId?: string;
}

/** A command answered without the AI. */
export interface Builtin {
  /** How to type it, shown in code in the help text, e.g. "stop <task id>". */
  usage: string;
  /** What it does, a few words for the help text, e.g. "cancel a task" (👑 is added for monarch-only ones). */
  about: string;
  /** Matched against the trimmed command; the match (with its groups) is passed to `run`. */
  pattern: RegExp;
  /** Refuse anyone but the monarch before running. */
  monarchOnly?: boolean;
  run(match: RegExpMatchArray, env: BuiltinEnv): BuiltinReply | string | Promise<BuiltinReply | string>;
}

export const MONARCH_ONLY = "Only the monarch may do that.";
