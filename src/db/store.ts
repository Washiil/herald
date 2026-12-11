import type { Changes, Database, SQLQueryBindings } from "bun:sqlite";
import { EFFORTS, type ModelChoice } from "../config/index.ts";
import type { EndStatus } from "../util/outcome.ts";
import { commandCode } from "./code-log.ts";
import type {
  BlockedChannelRow,
  CodeEntry,
  CommandRow,
  CourtierRow,
  InboundInput,
  InboundQuery,
  InboundRow,
  NoteRow,
  OutboundDmInput,
  StatusRow,
  StudioMessageInput,
  StudioMessageRow,
  StudioSessionChanges,
  StudioSessionRow,
  TaskRow,
  TaskStatus,
  UsageInput,
  UsageTotals,
} from "./schema.ts";

type Params = SQLQueryBindings[];

type InboundFilter = Exclude<keyof InboundQuery, "limit">;
/** The condition each inbound filter adds. Each is a plain comparison, so the primary key and the (user_id, ...) index apply. */
const INBOUND_FILTERS: Record<InboundFilter, string> = {
  userId: "user_id = ?",
  isDm: "is_dm = ?",
  handledAs: "handled_as = ?",
  before: "id < ?",
};

/** The column each change to a Studio session sets. */
const STUDIO_SESSION_COLUMNS: Record<keyof StudioSessionChanges, string> = {
  title: "title",
  draft: "draft",
  base: "base",
  taskId: "task_id",
  guildId: "guild_id",
  model: "model",
  effort: "effort",
};

/** Typed access to Herald's own tables. Generated code gets the raw `db` (and `kv`) instead. */
export class Store {
  constructor(readonly db: Database) {}

  // --- query helpers ---
  private one<T>(sql: string, ...params: Params): T | null {
    return this.db.query(sql).get(...params) as T | null;
  }
  private all<T>(sql: string, ...params: Params): T[] {
    return this.db.query(sql).all(...params) as T[];
  }
  private run(sql: string, ...params: Params): Changes {
    return this.db.query(sql).run(...params);
  }

  // --- kv ---
  kvGet<T = unknown>(key: string): T | undefined {
    const row = this.one<{ value: string }>("SELECT value FROM kv WHERE key = ?", key);
    return row ? (JSON.parse(row.value) as T) : undefined;
  }
  kvSet(key: string, value: unknown): void {
    this.run(
      "INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      key,
      JSON.stringify(value ?? null),
    );
  }
  kvDelete(key: string): void {
    this.run("DELETE FROM kv WHERE key = ?", key);
  }
  kvKeys(): string[] {
    return this.all<{ key: string }>("SELECT key FROM kv ORDER BY key").map((r) => r.key);
  }

  // --- Herald's own state (herald_state: one value per key, kept apart from generated code's kv) ---
  private stateGet(key: string): string | null {
    return this.one<{ value: string }>("SELECT value FROM herald_state WHERE key = ?", key)?.value ?? null;
  }
  /** Sets a key, or deletes it for null. */
  private stateSet(key: string, value: string | null): void {
    if (value === null) this.run("DELETE FROM herald_state WHERE key = ?", key);
    else this.run("INSERT INTO herald_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
  }
  /** The model and effort the monarch chose in the admin panel over herald.toml's, or null if they haven't (or it's unreadable). */
  modelChoice(): ModelChoice | null {
    const stored = this.stateGet("model_choice");
    if (!stored) return null;
    let choice: { model?: unknown; effort?: unknown } | null;
    try {
      choice = JSON.parse(stored);
    } catch {
      return null;
    }
    const { model, effort } = choice ?? {};
    const known = EFFORTS.find((e) => e === effort);
    if (typeof model !== "string" || model === "" || !known) return null;
    return { model, effort: known };
  }
  /** Keeps the monarch's model choice across restarts; null forgets it, going back to herald.toml's. */
  setModelChoice(choice: ModelChoice | null): void {
    this.stateSet("model_choice", choice && JSON.stringify({ model: choice.model, effort: choice.effort }));
  }

  // --- tasks ---
  insertTask(t: {
    id: string;
    description: string;
    code: string;
    commandId: number | null;
    ownerId?: string | null;
    guildId?: string | null;
    /** The task whose decree wrote its code, if one did (see TaskRow.written_by_task). */
    writtenByTask?: string | null;
  }): void {
    this.run(
      `INSERT INTO tasks (id, description, code, created_at, command_id, owner_id, guild_id, written_by_task)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      t.id,
      t.description,
      t.code,
      Date.now(),
      t.commandId,
      t.ownerId ?? null,
      t.guildId ?? null,
      t.writtenByTask ?? null,
    );
  }
  getTask(id: string): TaskRow | null {
    return this.one<TaskRow>("SELECT * FROM tasks WHERE id = ?", id);
  }
  /** The task whose setup was running at boot and hasn't finished: if Herald froze there, it's the culprit. */
  restoringTask(): string | null {
    return this.stateGet("restoring_task");
  }
  setRestoringTask(id: string | null): void {
    this.stateSet("restoring_task", id);
  }
  activeTasks(): TaskRow[] {
    return this.all<TaskRow>("SELECT * FROM tasks WHERE status = 'active' ORDER BY created_at");
  }
  /** The still-active tasks a decree created. */
  activeTasksOf(commandId: number): TaskRow[] {
    return this.all<TaskRow>("SELECT * FROM tasks WHERE status = 'active' AND command_id = ? ORDER BY created_at", commandId);
  }
  /**
   * Replaces a task's code and description, clearing the last error the old code left. `writtenByTask` names the task whose
   * decree wrote the new code, if one did; a task once so named stays so (see TaskRow.written_by_task).
   */
  updateTask(id: string, t: { code: string; description: string; writtenByTask?: string | null }): void {
    this.run(
      "UPDATE tasks SET code = ?, description = ?, last_error = NULL, written_by_task = COALESCE(?, written_by_task) WHERE id = ?",
      t.code,
      t.description,
      t.writtenByTask ?? null,
      id,
    );
  }
  /** Changes only a task's description (its code, state and last error stay). */
  renameTask(id: string, description: string): void {
    this.run("UPDATE tasks SET description = ? WHERE id = ?", description, id);
  }
  /**
   * Deletes a task whose setup failed before it ever ran (errored, no runs); others stay. Whether it was deleted. (Its
   * failed setup has already announced `task.status` "error" for its id, which then no longer exists: harmless, though
   * a live feed may show it for a while.)
   */
  discardFailedTask(id: string): boolean {
    return this.run("DELETE FROM tasks WHERE id = ? AND status = 'error' AND runs = 0", id).changes > 0;
  }
  saveTaskState(id: string, state: unknown): void {
    this.saveTaskStateJson(id, JSON.stringify(state ?? {}));
  }
  /** Saves a task's state already turned into JSON (by its owner: see TaskManager's persistState). */
  saveTaskStateJson(id: string, json: string): void {
    this.run("UPDATE tasks SET state = ? WHERE id = ?", json, id);
  }
  /** Sets a task's status; ending it (anything but active) records when. */
  setTaskStatus(id: string, status: TaskStatus, lastError: string | null = null, at = Date.now()): void {
    const endedAt = status === "active" ? null : at;
    this.run("UPDATE tasks SET status = ?, last_error = ?, ended_at = ? WHERE id = ?", status, lastError, endedAt, id);
  }
  /** Counts one run of a task's listener or timer. */
  recordTaskRun(id: string, at = Date.now()): void {
    this.run("UPDATE tasks SET runs = runs + 1, last_run_at = ? WHERE id = ?", at, id);
  }
  /**
   * Tasks that ended since `since` with one of `statuses` (by default, finished or errored), newest first,
   * in server `guildId` (and any with none) if given.
   */
  endedTasks(since: number, guildId?: string | null, limit = 5, statuses: TaskStatus[] = ["done", "error"]): TaskRow[] {
    return this.all<TaskRow>(
      `SELECT * FROM tasks WHERE status IN (${statuses.map(() => "?").join(", ")}) AND ended_at >= ?
       AND (? IS NULL OR guild_id IS NULL OR guild_id = ?) ORDER BY ended_at DESC LIMIT ?`,
      ...statuses,
      since,
      guildId ?? null,
      guildId ?? null,
      limit,
    );
  }

  // --- statuses (ctx.status): one row per server, member and name; a row whose time is up counts as gone at once ---
  /**
   * Puts status `name` on a member, or, if they have it and its time isn't up, changes only when it ends and who set it
   * last. True if it's new (they didn't have it, or its time was up: that row is replaced).
   */
  putStatus(s: {
    guildId: string;
    userId: string;
    name: string;
    at: number;
    expiresAt: number | null;
    byUser: string;
    byTask: string | null;
  }): boolean {
    const kept = this.run(
      `UPDATE herald_statuses SET expires_at = ?, by_user = ?, by_task = ?
       WHERE guild_id = ? AND user_id = ? AND name = ? AND (expires_at IS NULL OR expires_at > ?)`,
      s.expiresAt,
      s.byUser,
      s.byTask,
      s.guildId,
      s.userId,
      s.name,
      s.at,
    );
    if (kept.changes) return false;
    this.run(
      "INSERT OR REPLACE INTO herald_statuses (guild_id, user_id, name, set_at, expires_at, by_user, by_task) VALUES (?, ?, ?, ?, ?, ?, ?)",
      s.guildId,
      s.userId,
      s.name,
      s.at,
      s.expiresAt,
      s.byUser,
      s.byTask,
    );
    return true;
  }
  /** Takes a status off a member; whether they had it (and its time wasn't up). */
  deleteStatus(guildId: string, userId: string, name: string, now = Date.now()): boolean {
    const live = this.run(
      "DELETE FROM herald_statuses WHERE guild_id = ? AND user_id = ? AND name = ? AND (expires_at IS NULL OR expires_at > ?)",
      guildId,
      userId,
      name,
      now,
    );
    return live.changes > 0;
  }
  /** Takes off a status whose time is up (a row from dueStatuses); whether it was still there. */
  deleteExpiredStatus(row: Pick<StatusRow, "guild_id" | "user_id" | "name">, now = Date.now()): boolean {
    const gone = this.run(
      "DELETE FROM herald_statuses WHERE guild_id = ? AND user_id = ? AND name = ? AND expires_at <= ?",
      row.guild_id,
      row.user_id,
      row.name,
      now,
    );
    return gone.changes > 0;
  }
  /** A member's statuses in a server, the oldest first. */
  statusesOf(guildId: string, userId: string, now = Date.now()): StatusRow[] {
    return this.all<StatusRow>(
      "SELECT * FROM herald_statuses WHERE guild_id = ? AND user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY set_at, name",
      guildId,
      userId,
      now,
    );
  }
  /** A user's statuses in every server, the oldest first (for the admin panel). */
  userStatuses(userId: string, now = Date.now()): StatusRow[] {
    return this.all<StatusRow>(
      "SELECT * FROM herald_statuses WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY set_at, guild_id, name",
      userId,
      now,
    );
  }
  /** Who has status `name` in a server, longest held first. */
  statusHolders(guildId: string, name: string, now = Date.now()): string[] {
    return this.all<{ user_id: string }>(
      "SELECT user_id FROM herald_statuses WHERE guild_id = ? AND name = ? AND (expires_at IS NULL OR expires_at > ?) ORDER BY set_at, user_id",
      guildId,
      name,
      now,
    ).map((r) => r.user_id);
  }
  /** The statuses in use in a server, each with how many members have it, the most worn first. */
  statusesInUse(guildId: string, now = Date.now()): { name: string; members: number }[] {
    return this.all<{ name: string; members: number }>(
      `SELECT name, COUNT(*) AS members FROM herald_statuses WHERE guild_id = ? AND (expires_at IS NULL OR expires_at > ?)
       GROUP BY name ORDER BY members DESC, name`,
      guildId,
      now,
    );
  }
  /** Statuses whose time is up (not yet swept), the earliest first. */
  dueStatuses(now = Date.now()): StatusRow[] {
    return this.all<StatusRow>("SELECT * FROM herald_statuses WHERE expires_at <= ? ORDER BY expires_at, guild_id, user_id, name", now);
  }
  /** When the next status ends by itself, or null if none will. */
  nextStatusExpiry(): number | null {
    return this.one<{ at: number | null }>("SELECT MIN(expires_at) AS at FROM herald_statuses")?.at ?? null;
  }

  // --- notes (what Herald remembers about people, runtime/memory.ts): per person, the most recently saved first ---
  /**
   * Saves a note, then keeps only `keep` about its person: the new one, whatever its time says (a clock set back, or
   * others stored with a time still to come), and the most recent of the rest. The note, and how many older ones went.
   */
  addNote(
    n: { userId: string; text: string; at: number; byUser: string; commandId: number | null },
    keep: number,
  ): { note: NoteRow; dropped: number } {
    return this.db.transaction(() => {
      const note = this.one<NoteRow>(
        "INSERT INTO herald_notes (user_id, text, at, by_user, command_id) VALUES (?, ?, ?, ?, ?) RETURNING *",
        n.userId,
        n.text,
        n.at,
        n.byUser,
        n.commandId,
      )!;
      const dropped = this.run(
        `DELETE FROM herald_notes WHERE user_id = ? AND id != ? AND id NOT IN
         (SELECT id FROM herald_notes WHERE user_id = ? AND id != ? ORDER BY at DESC, id DESC LIMIT ?)`,
        n.userId,
        note.id,
        n.userId,
        note.id,
        keep - 1,
      ).changes;
      return { note, dropped };
    })();
  }
  /** A person's notes, the most recently saved first. */
  notesOf(userId: string): NoteRow[] {
    return this.all<NoteRow>("SELECT * FROM herald_notes WHERE user_id = ? ORDER BY at DESC, id DESC", userId);
  }
  getNote(id: number): NoteRow | null {
    return this.one<NoteRow>("SELECT * FROM herald_notes WHERE id = ?", id);
  }
  /**
   * Gives a note new words, said by `byUser` at `at` outside any decree (an edit in the panel): it keeps its id, and counts
   * as saved then. The note as it is now, or null if there's no such note.
   */
  rewriteNote(id: number, n: { text: string; at: number; byUser: string }): NoteRow | null {
    return this.one<NoteRow>(
      "UPDATE herald_notes SET text = ?, at = ?, by_user = ?, command_id = NULL WHERE id = ? RETURNING *",
      n.text,
      n.at,
      n.byUser,
      id,
    );
  }
  /** Drops a note; whether there was one. */
  deleteNote(id: number): boolean {
    return this.run("DELETE FROM herald_notes WHERE id = ?", id).changes > 0;
  }

  // --- commands ---
  insertCommand(c: {
    channelId: string;
    text: string;
    userId?: string | null;
    messageId?: string | null;
    guildId?: string | null;
    /** The task that issued it (ctx.decree), if one did. */
    taskId?: string | null;
  }): number {
    return this.one<{ id: number }>(
      "INSERT INTO commands (at, channel_id, text, user_id, message_id, guild_id, task_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
      Date.now(),
      c.channelId,
      c.text,
      c.userId ?? null,
      c.messageId ?? null,
      c.guildId ?? null,
      c.taskId ?? null,
    )!.id;
  }
  appendCommandCode(id: number, entry: CodeEntry): void {
    const row = this.one<{ code: string }>("SELECT code FROM commands WHERE id = ?", id);
    if (!row) return;
    const list = commandCode(row);
    list.push(entry);
    this.run("UPDATE commands SET code = ? WHERE id = ?", JSON.stringify(list), id);
  }
  finishCommand(id: number, status: EndStatus, outcome: string): void {
    this.run("UPDATE commands SET status = ?, outcome = ? WHERE id = ?", status, outcome, id);
  }
  getCommand(id: number): CommandRow | null {
    return this.one<CommandRow>("SELECT * FROM commands WHERE id = ?", id);
  }
  /** The decree given by a Discord message. */
  commandByMessage(messageId: string): CommandRow | null {
    return this.one<CommandRow>("SELECT * FROM commands WHERE message_id = ?", messageId);
  }
  /** The latest decrees, newest first: in one server if `guildId` is given, else in all. */
  recentCommands(limit: number, guildId?: string | null): CommandRow[] {
    if (!guildId) return this.all<CommandRow>("SELECT * FROM commands ORDER BY id DESC LIMIT ?", limit);
    return this.all<CommandRow>("SELECT * FROM commands WHERE guild_id = ? ORDER BY id DESC LIMIT ?", guildId, limit);
  }
  /** The server the most recent decree acted on. */
  latestCommandGuildId(): string | null {
    return (
      this.one<{ guild_id: string }>("SELECT guild_id FROM commands WHERE guild_id IS NOT NULL ORDER BY id DESC LIMIT 1")?.guild_id ?? null
    );
  }

  // --- rows from before servers were recorded ---
  /** Channels of decrees with no server recorded. */
  unscopedCommandChannels(): string[] {
    return this.all<{ channel_id: string }>("SELECT DISTINCT channel_id FROM commands WHERE guild_id IS NULL").map((r) => r.channel_id);
  }
  /** Records the server for every decree given in `channelId` that has none. */
  scopeCommands(channelId: string, guildId: string): void {
    this.run("UPDATE commands SET guild_id = ? WHERE channel_id = ? AND guild_id IS NULL", guildId, channelId);
  }
  /** Gives each task with no server its decree's server, or `fallbackGuildId`. */
  scopeTasks(fallbackGuildId: string): void {
    this.run(
      `UPDATE tasks SET guild_id = COALESCE((SELECT c.guild_id FROM commands c WHERE c.id = tasks.command_id), ?)
       WHERE guild_id IS NULL`,
      fallbackGuildId,
    );
  }

  // --- courtiers ---
  addCourtier(userId: string, name: string): boolean {
    const result = this.run(
      "INSERT INTO courtiers (user_id, name, added_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name",
      userId,
      name,
      Date.now(),
    );
    return result.changes > 0;
  }
  /** Takes someone out of the court, and the powers granted them with them. False if they weren't in it. */
  private readonly appointments = new Map<string, AbortController>();
  appointmentSignal(id: string): AbortSignal {
    if (!this.isCourtier(id)) return AbortSignal.abort();
    if (!this.appointments.has(id)) this.appointments.set(id, new AbortController());
    return this.appointments.get(id)!.signal;
  }
  removeCourtier(userId: string): boolean {
    const changed = this.run("DELETE FROM courtiers WHERE user_id = ?", userId).changes > 0;
    this.appointments.get(userId)?.abort();
    this.appointments.delete(userId);
    return changed;
  }
  isCourtier(userId: string): boolean {
    return !!this.one("SELECT 1 FROM courtiers WHERE user_id = ?", userId);
  }
  getCourtier(userId: string): CourtierRow | null {
    return this.one<CourtierRow>("SELECT * FROM courtiers WHERE user_id = ?", userId);
  }
  courtiers(): CourtierRow[] {
    return this.all<CourtierRow>("SELECT * FROM courtiers ORDER BY added_at");
  }
  /**
   * The keys of the powers granted courtier `userId`, as stored (court/powers.ts says which mean anything): none if they
   * have none, aren't in the court, or their list is damaged.
   */
  courtierPowers(userId: string): string[] {
    const stored = this.one<{ powers: string }>("SELECT powers FROM courtiers WHERE user_id = ?", userId)?.powers;
    if (!stored) return [];
    let keys: unknown;
    try {
      keys = JSON.parse(stored);
    } catch {
      return [];
    }
    return Array.isArray(keys) ? keys.filter((key): key is string => typeof key === "string") : [];
  }
  /** Grants courtier `userId` exactly the powers `keys` (none, for []). False if they aren't in the court. */
  setCourtierPowers(userId: string, keys: readonly string[]): boolean {
    return this.run("UPDATE courtiers SET powers = ? WHERE user_id = ?", JSON.stringify([...new Set(keys)]), userId).changes > 0;
  }

  // --- blocked channels ---
  /** Blocks a channel. Returns false if it was already blocked. */
  blockChannel(channelId: string, name: string | null): boolean {
    return (
      this.run("INSERT OR IGNORE INTO blocked_channels (channel_id, name, added_at) VALUES (?, ?, ?)", channelId, name, Date.now())
        .changes > 0
    );
  }
  unblockChannel(channelId: string): boolean {
    return this.run("DELETE FROM blocked_channels WHERE channel_id = ?", channelId).changes > 0;
  }
  blockedChannels(): BlockedChannelRow[] {
    return this.all<BlockedChannelRow>("SELECT * FROM blocked_channels ORDER BY added_at, channel_id");
  }
  blockedChannelIds(): Set<string> {
    return new Set(this.all<{ channel_id: string }>("SELECT channel_id FROM blocked_channels").map((r) => r.channel_id));
  }

  // --- usage ---
  recordUsage(u: UsageInput): void {
    this.run(
      `INSERT INTO usage (at, source, command_id, task_id, user_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      Date.now(),
      u.source,
      u.commandId ?? null,
      u.taskId ?? null,
      u.userId ?? null,
      u.model,
      u.inputTokens,
      u.outputTokens,
      u.cacheReadTokens,
      u.cacheWriteTokens,
      u.costUsd,
    );
  }
  usageSince(sinceMs: number): UsageTotals {
    return this.one<UsageTotals>(
      `SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens), 0) AS input,
              COALESCE(SUM(output_tokens), 0) AS output, COALESCE(SUM(cost_usd), 0) AS cost
       FROM usage WHERE at >= ?`,
      sinceMs,
    )!;
  }
  /** Cost per command, counting both the decree itself and ctx.ai calls it made directly. */
  commandCosts(ids: number[]): Map<number, number> {
    if (!ids.length) return new Map();
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.all<{ id: number; cost: number }>(
      `SELECT command_id AS id, SUM(cost_usd) AS cost FROM usage WHERE command_id IN (${placeholders}) GROUP BY command_id`,
      ...ids,
    );
    return new Map(rows.map((r) => [r.id, r.cost]));
  }
  topCommands(limit: number): { id: number; text: string; cost: number }[] {
    return this.all(
      `SELECT c.id, c.text, SUM(u.cost_usd) AS cost FROM usage u JOIN commands c ON c.id = u.command_id
       GROUP BY c.id ORDER BY cost DESC LIMIT ?`,
      limit,
    );
  }
  topTasks(limit: number): { id: string; description: string; calls: number; cost: number }[] {
    return this.all(
      `SELECT t.id, t.description, COUNT(*) AS calls, SUM(u.cost_usd) AS cost FROM usage u JOIN tasks t ON t.id = u.task_id
       GROUP BY t.id ORDER BY cost DESC LIMIT ?`,
      limit,
    );
  }

  // --- inbound messages ---
  /** Logs a message addressed to Herald; returns its row id. */
  logInbound(m: InboundInput): number {
    return this.one<{ id: number }>(
      `INSERT INTO inbound_messages (at, user_id, user_name, guild_id, channel_id, is_dm, text, handled_as, command_id, task_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      m.at,
      m.userId,
      m.userName,
      m.guildId,
      m.channelId,
      m.isDm ? 1 : 0,
      m.text,
      m.handledAs,
      m.commandId,
      m.taskId,
    )!.id;
  }
  /** Logged messages matching every filter given, newest first. */
  inbound(q: InboundQuery): InboundRow[] {
    const filters = (Object.keys(INBOUND_FILTERS) as InboundFilter[]).filter((key) => q[key] !== undefined);
    const where = filters.length ? `WHERE ${filters.map((key) => INBOUND_FILTERS[key]).join(" AND ")}` : "";
    return this.all<InboundRow>(
      `SELECT * FROM inbound_messages ${where} ORDER BY id DESC LIMIT ?`,
      ...filters.map((key) => q[key]!),
      q.limit,
    );
  }
  /** Forgets messages, to Herald and from it, logged before `beforeMs`; returns how many. */
  pruneMessages(beforeMs: number): number {
    return (
      this.run("DELETE FROM inbound_messages WHERE at < ?", beforeMs).changes +
      this.run("DELETE FROM outbound_dms WHERE at < ?", beforeMs).changes
    );
  }

  // --- outbound DMs ---
  /** Logs a DM Herald sent; returns its row id. */
  logOutboundDm(m: OutboundDmInput): number {
    return this.one<{ id: number }>(
      "INSERT INTO outbound_dms (at, user_id, channel_id, text, files) VALUES (?, ?, ?, ?, ?) RETURNING id",
      m.at,
      m.userId,
      m.channelId,
      m.text,
      m.files,
    )!.id;
  }

  // --- Studio sessions (the admin panel's: one task's draft and its chat with Claude) ---
  /**
   * A new session, linked to a task or to none yet: `base` is its task's live code (null without a task), which `draft`
   * starts out matching or not. `userId` is the courtier whose it is; left out, it's the monarch's.
   */
  createStudioSession(
    s: { taskId?: string | null; title: string; guildId: string | null; draft: string; base: string | null; userId?: string | null },
    at = Date.now(),
  ): StudioSessionRow {
    return this.one<StudioSessionRow>(
      `INSERT INTO studio_sessions (task_id, title, guild_id, draft, base, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
      s.taskId ?? null,
      s.title,
      s.guildId,
      s.draft,
      s.base,
      at,
      at,
      s.userId ?? null,
    )!;
  }
  getStudioSession(id: number): StudioSessionRow | null {
    return this.one<StudioSessionRow>("SELECT * FROM studio_sessions WHERE id = ?", id);
  }
  /** The session last touched that's linked to task `taskId`, of those whose `userId` is (a courtier's; null for the monarch's). */
  latestStudioSession(taskId: string, userId: string | null = null): StudioSessionRow | null {
    return this.one<StudioSessionRow>(
      "SELECT * FROM studio_sessions WHERE task_id = ? AND user_id IS ? ORDER BY updated_at DESC, id DESC LIMIT 1",
      taskId,
      userId,
    );
  }
  /** Applies the changes given (keys left out stay as they are) and marks the session touched. False if there's no such session. */
  updateStudioSession(id: number, changes: StudioSessionChanges, at = Date.now()): boolean {
    const keys = (Object.keys(STUDIO_SESSION_COLUMNS) as (keyof StudioSessionChanges)[]).filter((key) => changes[key] !== undefined);
    const sets = [...keys.map((key) => `${STUDIO_SESSION_COLUMNS[key]} = ?`), "updated_at = ?"];
    return this.run(`UPDATE studio_sessions SET ${sets.join(", ")} WHERE id = ?`, ...keys.map((key) => changes[key]!), at, id).changes > 0;
  }
  /** Deletes a session and its chat (never its task). False if there was no such session. */
  deleteStudioSession(id: number): boolean {
    return this.db.transaction(() => {
      this.run("DELETE FROM studio_messages WHERE session_id = ?", id);
      return this.run("DELETE FROM studio_sessions WHERE id = ?", id).changes > 0;
    })();
  }
  /** Adds a message to a session's chat (done, unless it says otherwise), touching the session; returns the message as stored. */
  addStudioMessage(m: StudioMessageInput, at = Date.now()): StudioMessageRow {
    return this.db.transaction(() => {
      this.run("UPDATE studio_sessions SET updated_at = ? WHERE id = ?", at, m.session_id);
      return this.one<StudioMessageRow>(
        `INSERT INTO studio_messages (session_id, at, role, text, code, cost_usd, status, model, lookups)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`,
        m.session_id,
        at,
        m.role,
        m.text,
        m.code,
        m.cost_usd,
        m.status ?? "done",
        m.model ?? null,
        m.lookups?.length ? JSON.stringify(m.lookups) : null,
      )!;
    })();
  }
  /** A session's chat, oldest first. */
  studioMessages(sessionId: number): StudioMessageRow[] {
    return this.all<StudioMessageRow>("SELECT * FROM studio_messages WHERE session_id = ? ORDER BY id", sessionId);
  }

  /** Names of tables created by generated code (the `x_` namespace). */
  customTables(): string[] {
    return this.all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'x\\_%' ESCAPE '\\' ORDER BY name",
    ).map((r) => r.name);
  }
}
