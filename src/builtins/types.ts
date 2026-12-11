import type { Requester } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import type { ChannelFinder } from "../discord/channels.ts";
import { type MemberFinder, memberNames, resolveMember } from "../discord/members.ts";
import type { Statuses } from "../runtime/statuses.ts";
import type { TaskManager } from "../runtime/tasks/index.ts";
import { ID_DIGITS, userIdFrom } from "../util/snowflake.ts";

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
  /** The monarch's user id, from Herald's settings. */
  monarchId: string;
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
  /**
   * Matched against the command on one line (oneLine: each run of whitespace one space); the match (with its groups) is
   * passed to `run`.
   */
  pattern: RegExp;
  /** Refuse anyone but the monarch before running. */
  monarchOnly?: boolean;
  /**
   * Answers the command; null when it turns out not to be this built-in (a word that only looks like a task id, as in
   * "code toast" or "stop tests", with no task of that id), so it goes on to the next built-in, or to Claude as a decree.
   */
  run(match: RegExpMatchArray, env: BuiltinEnv): BuiltinReply | string | null | Promise<BuiltinReply | string | null>;
}

export const MONARCH_ONLY = "Only the monarch may do that.";

/**
 * A task id as typed after a command (`code`, `stop`), as a pattern fragment whose one group is the id: bare, or as
 * `tasks` prints it (in backticks) or quoted, with or without a #, so a pasted id isn't taken for a decree.
 */
export const TASK_ID = "[`'\"]?#?(t[a-z0-9]{4})[`'\"]?";

/**
 * Whom a command names after its word (`memory zed`, `status <@…>`), as a pattern fragment whose one group is it: a
 * mention, an id, `@name`, or one word that's someone's name, so a longer phrase ("status report on the server") stays
 * a decree.
 */
export const MEMBER = String.raw`(<@!?${ID_DIGITS}>|@?[^\s<>@]+)`;

/**
 * The user id MEMBER's group names: a mention or an id as it is (they may have left the server); an `@name` through the
 * member lookup `add … to the court` uses, with its replies when it's ambiguous or finds nobody; a bare word only if it's
 * exactly one of someone's names (any case). Null for a bare word that isn't, so "memory game" or "status update" goes on
 * to Claude as a decree rather than to a member whose name merely contains it.
 */
export async function memberId(named: string, { findMember }: BuiltinEnv): Promise<string | { reply: string } | null> {
  const id = userIdFrom(named);
  if (id) return id;
  if (named.startsWith("@")) {
    const member = await resolveMember(named, findMember);
    return typeof member === "string" ? { reply: member } : member.id;
  }
  const word = named.toLowerCase();
  const exact = (await findMember(named)).filter((m) => memberNames(m).includes(word));
  if (!exact.length) return null;
  const member = await resolveMember(named, async () => exact); // two of that very name: its ambiguity reply
  return typeof member === "string" ? { reply: member } : member.id;
}
