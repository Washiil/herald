/** Row shapes of Herald's own tables. Generated code keeps its own tables under the `x_` prefix. */

export type TaskStatus = "active" | "done" | "cancelled" | "error";
export type CommandStatus = "running" | "ok" | "error";

/** Herald's own tables, which courtiers' code may never touch. */
export const CORE_TABLES = [
  "tasks",
  "commands",
  "kv",
  "usage",
  "courtiers",
  "orders",
  "blocked_channels",
  "herald_state",
  "inbound_messages",
  "outbound_dms",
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
}

export interface CommandRow {
  id: number;
  at: number;
  channel_id: string;
  text: string;
  code: string; // JSON array of CodeEntry
  outcome: string | null;
  status: CommandStatus;
  /** Who gave the decree (null in rows from before this was recorded). */
  user_id: string | null;
  /** The Discord message that gave it, so a reply to it is a follow-up (null in older rows). */
  message_id: string | null;
  /** The server it acted on (for a DM decree, the server DM decrees act on). */
  guild_id: string | null;
}

/** One snippet a decree ran, as recorded in its command row. */
export interface CodeEntry {
  tool: string;
  description: string;
  code: string;
}

export interface OrderRow {
  name: string;
  description: string;
  code: string;
  created_at: number;
  uses: number;
  last_used_at: number | null;
  /** The courtier who saved it, or null if the monarch did. A courtier's order always runs with courtier limits. */
  owner_id: string | null;
}

export interface CourtierRow {
  user_id: string;
  name: string;
  added_at: number;
}

export interface BlockedChannelRow {
  channel_id: string;
  /** The channel's name when it was blocked, for display (null for the defaults). */
  name: string | null;
  added_at: number;
}

/** What Herald made of a message addressed to it: nothing (not from the court), a built-in, an order cast or a decree. */
export const HANDLED_AS = ["ignored", "builtin", "order", "decree"] as const;
export type HandledAs = (typeof HANDLED_AS)[number];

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
  /** The command row of the decree or order cast it gave. */
  commandId: number | null;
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

export interface UsageInput {
  /** A decree's own turns, a ctx.ai call, or the admin panel's AI features. */
  source: "decree" | "ai" | "admin";
  commandId?: number | null;
  taskId?: string | null;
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
