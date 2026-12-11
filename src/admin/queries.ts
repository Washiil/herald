/**
 * The admin panel's own SQL, kept out of Store so the bot's core stays small. Each takes the bot's
 * database and runs only when the panel asks.
 */
import type { Database } from "bun:sqlite";
import type { CommandRow, CommandStatus, InboundRow, OutboundDmRow, TaskRow, UsageTotals } from "../db/index.ts";
import { startOfDay } from "../util/time.ts";
import type { DayDecrees, DaySpend, HistoryCounts, ModelSpend, StudioSessionsResponse, UserSpend } from "./api.ts";

/** A time range in ms: from inclusive, to exclusive. */
export interface Range {
  from: number;
  to: number;
}

export const ALL_TIME: Range = { from: 0, to: Number.MAX_SAFE_INTEGER };

/**
 * Who a usage row is charged to: whoever asked the panel's AI, else whoever gave the decree, else the task's owner, else
 * (an older panel call, a decree from before givers were recorded, a monarch's task, or none of these) the monarch.
 */
const CHARGED_TO = "COALESCE(u.user_id, c.user_id, t.owner_id, $monarch)";

/** Usage in `$from`..`$to` (when, its source and cost) with the user each row is charged to; just `$user`'s rows unless it's null. */
const CHARGED = `SELECT u.at, u.source, u.cost_usd, ${CHARGED_TO} AS user_id
  FROM usage u LEFT JOIN commands c ON c.id = u.command_id LEFT JOIN tasks t ON t.id = u.task_id
  WHERE u.at >= $from AND u.at < $to AND ($user IS NULL OR ${CHARGED_TO} = $user)`;

/** Rows of `column`'s user: `$user`, or no one recorded when `$user` is the monarch (their decrees from before givers were, and their tasks). */
const belongsTo = (column: string) => `(${column} = $user OR (${column} IS NULL AND $user = $monarch))`;

const range = ({ from, to }: Range) => ({ $from: from, $to: to });

/** The last `days` local days, today included. Counted in calendar days, so a DST change doesn't shift the start. */
export function lastDays(days: number, now = new Date()): Range {
  const from = new Date(startOfDay(now));
  from.setDate(from.getDate() - (days - 1));
  const to = new Date(startOfDay(now));
  to.setDate(to.getDate() + 1);
  return { from: +from, to: +to };
}

/** The local days `from` to `to` (YYYY-MM-DD), both included: from Herald's midnight starting the first to the one ending the last. */
export function daysBetween(from: string, to: string): Range {
  const start = localDay(from);
  const end = localDay(to);
  end.setDate(end.getDate() + 1);
  return { from: +start, to: +end };
}

/** Midnight starting a YYYY-MM-DD day, in Herald's time zone. */
function localDay(text: string): Date {
  const [year, month, day] = text.split("-").map(Number);
  return new Date(year!, month! - 1, day!);
}

/** Calls, tokens and spend in a range. */
export function usageIn(db: Database, r: Range): UsageTotals {
  return db
    .query(
      `SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens), 0) AS input,
              COALESCE(SUM(output_tokens), 0) AS output, COALESCE(SUM(cost_usd), 0) AS cost
       FROM usage WHERE at >= $from AND at < $to`,
    )
    .get(range(r)) as UsageTotals;
}

/** Spend per local day and source, oldest first; just one user's if `userId` is given. */
export function spendByDay(db: Database, monarchId: string, r: Range, userId: string | null = null): DaySpend[] {
  return db
    .query(
      `SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, source, SUM(cost_usd) AS cost, COUNT(*) AS calls
       FROM (${CHARGED}) GROUP BY day, source ORDER BY day, source`,
    )
    .all({ $monarch: monarchId, $user: userId, ...range(r) }) as DaySpend[];
}

export function spendByModel(db: Database, r: Range): ModelSpend[] {
  return db
    .query(
      `SELECT model, SUM(cost_usd) AS cost, COUNT(*) AS calls, SUM(input_tokens + cache_read_tokens + cache_write_tokens) AS input,
              SUM(output_tokens) AS output
       FROM usage WHERE at >= $from AND at < $to GROUP BY model ORDER BY cost DESC`,
    )
    .all(range(r)) as ModelSpend[];
}

export function spendByUser(db: Database, monarchId: string, r: Range): UserSpend[] {
  return db
    .query(`SELECT user_id AS userId, SUM(cost_usd) AS cost, COUNT(*) AS calls FROM (${CHARGED}) GROUP BY user_id ORDER BY cost DESC`)
    .all({ $monarch: monarchId, $user: null, ...range(r) }) as UserSpend[];
}

/** Someone Herald knows, as the database names them; the role and the name to show are worked out from this. */
export interface KnownPerson {
  id: string;
  /** Their name in the court list, if they're a courtier. */
  courtier_name: string | null;
  /** The display name on their latest message to Herald. */
  seen_name: string | null;
}

/** A user as the database knows them, with what they've done. */
export interface UserFacts extends KnownPerson {
  /** When they joined the court, if they're a courtier. */
  court_since: number | null;
  decrees: number;
  /** How many of their decrees failed. */
  failed: number;
  active_tasks: number;
  spend: number;
  last_seen: number | null;
}

/** Everyone Herald has heard from or about (in its messages, decrees, court or notes), and the monarch: `ids`, for a WITH. */
const KNOWN_IDS = `ids(id) AS (
  SELECT user_id FROM inbound_messages UNION SELECT COALESCE(user_id, $monarch) FROM commands
  UNION SELECT user_id FROM courtiers UNION SELECT $monarch
  UNION SELECT user_id FROM herald_notes
)`;
/** The display name on the latest message from `ids.id`. */
const SEEN_NAME = "(SELECT user_name FROM inbound_messages WHERE user_id = ids.id ORDER BY id DESC LIMIT 1)";

/** Everyone Herald knows (see KNOWN_IDS) as userFacts lists them, with only what names them: for looking people up by name. */
export function knownPeople(db: Database, monarchId: string, limit: number): KnownPerson[] {
  return db
    .query(
      `WITH ${KNOWN_IDS}
       SELECT ids.id, c.name AS courtier_name, ${SEEN_NAME} AS seen_name
       FROM ids
       LEFT JOIN courtiers c ON c.user_id = ids.id
       LEFT JOIN (SELECT COALESCE(user_id, $monarch) AS id, MAX(at) AS at FROM commands GROUP BY 1) d ON d.id = ids.id
       LEFT JOIN (SELECT user_id AS id, MAX(at) AS at FROM inbound_messages GROUP BY user_id) m ON m.id = ids.id
       ORDER BY MAX(COALESCE(d.at, 0), COALESCE(m.at, 0)) DESC, ids.id LIMIT $limit`,
    )
    .all({ $monarch: monarchId, $limit: limit }) as KnownPerson[];
}

/** Everyone Herald knows (see KNOWN_IDS), most recently seen first; just `userId` if given. */
export function userFacts(db: Database, monarchId: string, opts: { userId?: string; limit: number }): UserFacts[] {
  return db
    .query(
      `WITH ${KNOWN_IDS}
       SELECT ids.id, c.name AS courtier_name, c.added_at AS court_since, ${SEEN_NAME} AS seen_name,
              COALESCE(d.decrees, 0) AS decrees, COALESCE(d.failed, 0) AS failed, COALESCE(t.active_tasks, 0) AS active_tasks, COALESCE(s.spend, 0) AS spend,
              NULLIF(MAX(COALESCE(d.last_decree, 0), COALESCE(m.last_message, 0)), 0) AS last_seen
       FROM ids
       LEFT JOIN courtiers c ON c.user_id = ids.id
       LEFT JOIN (SELECT COALESCE(user_id, $monarch) AS id, COUNT(*) AS decrees, SUM(status = 'error') AS failed, MAX(at) AS last_decree FROM commands GROUP BY 1) d
         ON d.id = ids.id
       LEFT JOIN (SELECT user_id AS id, MAX(at) AS last_message FROM inbound_messages GROUP BY user_id) m ON m.id = ids.id
       LEFT JOIN (SELECT COALESCE(owner_id, $monarch) AS id, COUNT(*) AS active_tasks FROM tasks WHERE status = 'active' GROUP BY 1) t
         ON t.id = ids.id
       LEFT JOIN (SELECT user_id AS id, SUM(cost_usd) AS spend FROM (${CHARGED}) GROUP BY user_id) s ON s.id = ids.id
       WHERE $user IS NULL OR ids.id = $user
       ORDER BY last_seen DESC NULLS LAST, ids.id LIMIT $limit`,
    )
    .all({ $monarch: monarchId, $user: opts.userId ?? null, $limit: opts.limit, ...range(ALL_TIME) }) as UserFacts[];
}

/** A user's decrees, newest first, from before `before` (ms) if given. */
export function decreesOf(db: Database, monarchId: string, userId: string, limit: number, before?: number): CommandRow[] {
  return db
    .query(
      `SELECT * FROM commands WHERE ${belongsTo("user_id")} AND ($before IS NULL OR at < $before) ORDER BY at DESC, id DESC LIMIT $limit`,
    )
    .all({ $monarch: monarchId, $user: userId, $limit: limit, $before: before ?? null }) as CommandRow[];
}

/** How much of each kind a user's whole history holds (what loading every stretch of it would show). */
export function historyCounts(db: Database, monarchId: string, userId: string): HistoryCounts {
  return db
    .query(
      `WITH theirs AS (SELECT id, status FROM commands WHERE ${belongsTo("user_id")}),
            told AS (SELECT command_id FROM inbound_messages WHERE user_id = $user AND command_id IS NOT NULL)
       SELECT (SELECT COUNT(*) FROM inbound_messages WHERE user_id = $user)
                + (SELECT COUNT(*) FROM theirs WHERE id NOT IN told)
                + (SELECT COUNT(*) FROM outbound_dms WHERE user_id = $user) AS "all",
              (SELECT COUNT(*) FROM theirs) AS decrees,
              (SELECT COUNT(*) FROM theirs WHERE status = 'error') AS failed,
              (SELECT COUNT(*) FROM inbound_messages WHERE user_id = $user AND handled_as = 'builtin') AS builtin,
              (SELECT COUNT(*) FROM outbound_dms WHERE user_id = $user) AS dms`,
    )
    .get({ $monarch: monarchId, $user: userId }) as HistoryCounts;
}

/** A user's messages to Herald, newest first, from before `before` (ms) if given. */
export function messagesOf(db: Database, userId: string, limit: number, before?: number): InboundRow[] {
  return db
    .query(
      "SELECT * FROM inbound_messages WHERE user_id = $user AND ($before IS NULL OR at < $before) ORDER BY at DESC, id DESC LIMIT $limit",
    )
    .all({ $user: userId, $limit: limit, $before: before ?? null }) as InboundRow[];
}

/** The DMs Herald sent a user, newest first, from before `before` (ms) if given. */
export function dmsOf(db: Database, userId: string, limit: number, before?: number): OutboundDmRow[] {
  return db
    .query("SELECT * FROM outbound_dms WHERE user_id = $user AND ($before IS NULL OR at < $before) ORDER BY at DESC, id DESC LIMIT $limit")
    .all({ $user: userId, $limit: limit, $before: before ?? null }) as OutboundDmRow[];
}

/** A user's tasks, whatever their status, newest first. */
export function tasksOf(db: Database, monarchId: string, userId: string, limit: number): TaskRow[] {
  return db
    .query(`SELECT * FROM tasks WHERE ${belongsTo("owner_id")} ORDER BY created_at DESC LIMIT $limit`)
    .all({ $monarch: monarchId, $user: userId, $limit: limit }) as TaskRow[];
}

/** Decrees, newest first, from before the id `before` and with `status` if given. */
export function decreesPage(db: Database, opts: { before?: number; status?: CommandStatus; limit: number }): CommandRow[] {
  return db
    .query(
      `SELECT * FROM commands WHERE ($before IS NULL OR id < $before) AND ($status IS NULL OR status = $status)
       ORDER BY id DESC LIMIT $limit`,
    )
    .all({ $before: opts.before ?? null, $status: opts.status ?? null, $limit: opts.limit }) as CommandRow[];
}

/** How many decrees were given in a range, and how many of them failed. */
export function decreeCounts(db: Database, r: Range): { decrees: number; failed: number } {
  return db
    .query("SELECT COUNT(*) AS decrees, COALESCE(SUM(status = 'error'), 0) AS failed FROM commands WHERE at >= $from AND at < $to")
    .get(range(r)) as { decrees: number; failed: number };
}

/** Decrees per local day (only days with any), oldest first, with how many failed. */
export function decreesByDay(db: Database, r: Range): DayDecrees[] {
  return db
    .query(
      `SELECT date(at / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS decrees, SUM(status = 'error') AS failed
       FROM commands WHERE at >= $from AND at < $to GROUP BY day ORDER BY day`,
    )
    .all(range(r)) as DayDecrees[];
}

/** Decrees that failed in a range, newest first. */
export function failedDecrees(db: Database, r: Range, limit: number): CommandRow[] {
  return db
    .query("SELECT * FROM commands WHERE status = 'error' AND at >= $from AND at < $to ORDER BY id DESC LIMIT $limit")
    .all({ ...range(r), $limit: limit }) as CommandRow[];
}

/** Who gave the most decrees in a range (older rows without a giver count as the monarch's), with how many failed. */
export function decreesByUser(
  db: Database,
  monarchId: string,
  r: Range,
  limit: number,
): { userId: string; decrees: number; failed: number }[] {
  return db
    .query(
      `SELECT COALESCE(user_id, $monarch) AS userId, COUNT(*) AS decrees, SUM(status = 'error') AS failed
       FROM commands WHERE at >= $from AND at < $to GROUP BY 1 ORDER BY decrees DESC LIMIT $limit`,
    )
    .all({ $monarch: monarchId, $limit: limit, ...range(r) }) as { userId: string; decrees: number; failed: number }[];
}

/** Every task a decree started, whatever became of it. */
export function tasksStartedBy(db: Database, commandId: number): TaskRow[] {
  return db.query("SELECT * FROM tasks WHERE command_id = ? ORDER BY created_at").all(commandId) as TaskRow[];
}

/** The latest `limit` decrees task `taskId` issued (ctx.decree), newest first. */
export function decreesIssuedBy(db: Database, taskId: string, limit: number): CommandRow[] {
  return db.query("SELECT * FROM commands WHERE task_id = ? ORDER BY id DESC LIMIT ?").all(taskId, limit) as CommandRow[];
}

/** The logged message that gave a decree, if it was logged. */
export function messageOf(db: Database, commandId: number): InboundRow | null {
  return db.query("SELECT * FROM inbound_messages WHERE command_id = ?").get(commandId) as InboundRow | null;
}

/** A table's columns, in order, each with its declared type if it has one ("id TEXT"). */
export function columnsOf(db: Database, table: string): string[] {
  const columns = db.query("SELECT name, type FROM pragma_table_info(?) ORDER BY cid").all(table) as { name: string; type: string }[];
  return columns.map((c) => `${c.name} ${c.type}`.trim());
}

/** Every table and its columns, one line each ("tasks: id TEXT, description TEXT, ..."). */
export function schemaOf(db: Database): string {
  const tables = db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as {
    name: string;
  }[];
  return tables.map(({ name }) => `${name}: ${columnsOf(db, name).join(", ")}`).join("\n");
}

/**
 * The Studio sessions touched last, without their drafts, with how many chat messages each has and what they cost: every
 * one, or only courtier `userId`'s if given.
 */
export function studioSessions(db: Database, limit: number, userId?: string): Omit<StudioSessionsResponse[number], "owner">[] {
  return db
    .query(
      `SELECT s.id, s.kind, s.task_id, s.title, s.guild_id, s.model, s.effort, s.created_at, s.updated_at, s.user_id,
              COUNT(m.id) AS messages, COALESCE(SUM(m.cost_usd), 0) AS cost
       FROM studio_sessions s LEFT JOIN studio_messages m ON m.session_id = s.id
       WHERE $user IS NULL OR s.user_id = $user
       GROUP BY s.id ORDER BY s.updated_at DESC, s.id DESC LIMIT $limit`,
    )
    .all({ $user: userId ?? null, $limit: limit }) as Omit<StudioSessionsResponse[number], "owner">[];
}
