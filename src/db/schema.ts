/** Row shapes of Herald's own tables. Generated code keeps its own tables under the `x_` prefix. */

import type { Effort } from "../config/schema.ts";
import type { HandledAs, TaskStatus, UsageSource } from "../util/events.ts";
import type { EndStatus } from "../util/outcome.ts";

export { HANDLED_AS, type HandledAs, type TaskStatus } from "../util/events.ts";
/** A decree still running, or how it ended. */
export type CommandStatus = "running" | EndStatus;

/** Herald's own tables, which courtiers' code may never touch. */
export const CORE_TABLES = [
  "tasks",
  "commands",
  "kv",
  "usage",
  "courtiers",
  "blocked_channels",
  "herald_state",
  "inbound_messages",
  "outbound_dms",
  "studio_sessions",
  "studio_messages",
  // Named so, not "statuses", as the courtier SQL guard matches these as whole words: a courtier's query may say statuses.
  "herald_statuses",
  // Likewise: a courtier's own table may have notes.
  "herald_notes",
] as const;

export interface TaskRow {
  id: string;
  description: string;
  code: string;
  state: string; // JSON
  status: TaskStatus;
  last_error: string | null;
  created_at: number;
  command_id: number | null;
  /** The courtier who created the task; null for the monarch's. */
  owner_id: string | null;
  /** The server the task belongs to: it only sees that server's events (null only if Herald was in none). */
  guild_id: string | null;
  /** How many times its listeners and timers have run. */
  runs: number;
  last_run_at: number | null;
  /** When it finished, errored or was cancelled; null while active. */
  ended_at: number | null;
  /**
   * The task whose decree (ctx.decree) last wrote this task's code, if one ever did: then this task's own ctx.decree never
   * works, whoever changes it later, so tasks can't set off decrees in a chain. Null for code only people's decrees and the
   * panel wrote.
   */
  written_by_task: string | null;
}

/** A status code put on a member in one server (ctx.status), until it's cleared or its time is up. */
export interface StatusRow {
  guild_id: string;
  user_id: string;
  /** Lowercase letters, digits, "-" and "_", 32 at most. */
  name: string;
  /** When it began (setting it again changes only when it ends). */
  set_at: number;
  /** When it ends by itself; null if only clearing it does. */
  expires_at: number | null;
  /** Whose code set it last. */
  by_user: string;
  /** The task whose code set it last, if a task's did. */
  by_task: string | null;
}

/**
 * A note Herald keeps on a person (runtime/memory.ts): something they said about themselves, or the monarch said about
 * them, saved during a decree or in the panel. Per person, across servers.
 */
export interface NoteRow {
  id: number;
  /** Who it's about. */
  user_id: string;
  /** Plain text on one line, 1 to 200 characters. */
  text: string;
  /** When it was saved (or last edited in the panel). */
  at: number;
  /** Who said it: whoever gave the decree that saved it, or the monarch who saved or edited it in the panel. */
  by_user: string;
  /** The decree that saved it; null if it was saved or last edited in the panel. */
  command_id: number | null;
}

export interface CommandRow {
  id: number;
  at: number;
  /** Where it was given; for a decree a task issued, the channel it acts in ("" if none). */
  channel_id: string;
  text: string;
  code: string; // JSON array of CodeEntry
  outcome: string | null;
  status: CommandStatus;
  /** Who gave the decree (null in rows from before this was recorded). */
  user_id: string | null;
  /** The Discord message that gave it, so a reply to it is a follow-up (null in older rows, and for a task's decree). */
  message_id: string | null;
  /** The server it acted on (for a DM decree, the server DM decrees act on). */
  guild_id: string | null;
  /** The task that issued it (ctx.decree), its text written by that task's code; null for a decree someone gave. */
  task_id: string | null;
}

/** One snippet a decree ran, as recorded in its command row. */
export interface CodeEntry {
  tool: string;
  description: string;
  code: string;
}

export interface CourtierRow {
  user_id: string;
  name: string;
  added_at: number;
  /** The powers the monarch has granted them (court/powers.ts), as a JSON list of their keys: read it with Store.courtierPowers. */
  powers: string;
}

export interface BlockedChannelRow {
  channel_id: string;
  /** The channel's name when it was blocked, for display (null for the defaults). */
  name: string | null;
  added_at: number;
}

/** A DM or @mention addressed to Herald, as logged. */
export interface InboundInput {
  at: number;
  userId: string;
  userName: string;
  guildId: string | null;
  channelId: string;
  isDm: boolean;
  text: string;
  handledAs: HandledAs;
  /** The command row of the decree it gave. */
  commandId: number | null;
  /** The task whose command (task.command) it was. */
  taskId: string | null;
}

export interface InboundRow {
  id: number;
  at: number;
  user_id: string;
  /** Their display name when they sent it. */
  user_name: string;
  guild_id: string | null;
  channel_id: string;
  /** 1 for a DM, 0 for an @mention in a server. */
  is_dm: number;
  text: string;
  handled_as: HandledAs;
  command_id: number | null;
  /** The task whose command (task.command) it was (null in rows from before tasks had commands). */
  task_id: string | null;
}

/** A DM Herald sent, as logged. */
export interface OutboundDmInput {
  at: number;
  /** Who it went to. */
  userId: string;
  channelId: string;
  /** Its text, or its embeds' when it had none. */
  text: string;
  /** How many files it carried. */
  files: number;
}

export interface OutboundDmRow {
  id: number;
  at: number;
  user_id: string;
  channel_id: string;
  text: string;
  files: number;
}

/** Which logged messages to list, newest first. */
export interface InboundQuery {
  userId?: string;
  isDm?: boolean;
  handledAs?: HandledAs;
  /** Only messages logged before this one (its id), for paging back: ids are in the order they were logged. */
  before?: number;
  limit: number;
}

/** What a Studio session builds: a task (code that keeps running). */
export type StudioKind = "task";

/** A task being built in the admin panel's Studio: its draft, and the task it's linked to once there is one. */
export interface StudioSessionRow {
  id: number;
  kind: StudioKind;
  /** The task it builds on or started; null until it's started. Deleting the session leaves the task be. */
  task_id: string | null;
  /** What the task is called (its description once started); may be empty. */
  title: string;
  /** The server the task is (or will be) in. */
  guild_id: string | null;
  /** The model and effort its chat asks Claude with; null for whatever Herald uses. */
  model: string | null;
  effort: Effort | null;
  /** The code in the Studio's editor, saved as it's typed (not what the task runs). */
  draft: string;
  /**
   * The task's live code as the draft last matched it (null without a task): so a draft left untouched follows the task when
   * it changes elsewhere, and one edited since is known to be behind.
   */
  base: string | null;
  created_at: number;
  /** When anything in it last changed, its draft included. */
  updated_at: number;
  /** The courtier whose session it is; null for the monarch's. Only they (and the monarch) may see or touch it. */
  user_id: string | null;
}

/** What may be changed on a Studio session (each change also moves its updated_at). */
export interface StudioSessionChanges {
  title?: string;
  draft?: string;
  base?: string | null;
  /** Linking the session to the task it started (or to none). */
  taskId?: string | null;
  /** The server it's (to be) started in. */
  guildId?: string | null;
  model?: string | null;
  effort?: Effort | null;
}

/** One message of a Studio session's chat. */
export interface StudioMessageRow {
  id: number;
  session_id: number;
  at: number;
  /** The monarch's or Claude's. */
  role: "user" | "assistant";
  /** The message, or a reply's markdown summary. */
  text: string;
  /** The code a message was sent with, or the code a reply wrote; null if none. */
  code: string | null;
  /** What a reply cost (it's in usage too, as source "admin"); 0 for the monarch's. */
  cost_usd: number;
  /** How a reply ended: done, stopped part way (its text is what came before; it has no code), or failed (its text says why). */
  status: StudioMessageStatus;
  /** The model that wrote a reply; null for the monarch's messages. */
  model: string | null;
  /** What a reply looked up while writing, as a JSON list of labels ("channels", "members 'colden'"); null if nothing. */
  lookups: string | null;
}

export const STUDIO_MESSAGE_STATUSES = ["done", "stopped", "failed"] as const;
export type StudioMessageStatus = (typeof STUDIO_MESSAGE_STATUSES)[number];

export type StudioMessageInput = Pick<StudioMessageRow, "session_id" | "role" | "text" | "code" | "cost_usd"> &
  Partial<Pick<StudioMessageRow, "status" | "model">> & { lookups?: string[] };

export interface UsageInput {
  /** A decree's own turns, a ctx.ai call, or the admin panel's AI features. */
  source: UsageSource;
  commandId?: number | null;
  taskId?: string | null;
  /** Who asked, for the admin panel's AI features: the signed-in person, charged for it ahead of any decree or task. */
  userId?: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  costUsd: number;
}

export interface UsageTotals {
  calls: number;
  input: number;
  output: number;
  cost: number;
}
