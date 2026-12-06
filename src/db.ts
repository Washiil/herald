import { Database } from "bun:sqlite";
import { SUMMARY_ORDER } from "./orders.ts";

export type TaskStatus = "active" | "done" | "cancelled" | "error";
export type CommandStatus = "running" | "ok" | "error";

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
}

/** One snippet a decree ran, as recorded in its command row. */
export interface CodeEntry {
  tool: string;
  description: string;
  code: string;
}

export const CORE_TABLES = ["tasks", "commands", "kv", "usage", "courtiers", "orders"] as const;

export interface OrderRow {
  name: string;
  description: string;
  code: string;
  created_at: number;
  uses: number;
  last_used_at: number | null;
}

export interface CourtierRow {
  user_id: string;
  name: string;
  added_at: number;
}

export interface UsageInput {
  source: "decree" | "ai";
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

/** Each entry upgrades the schema by one version; never edit a shipped entry, append a new one. */
const MIGRATIONS: (string | ((db: Database) => void))[] = [
  `
  CREATE TABLE tasks (
    id          TEXT PRIMARY KEY,
    description TEXT NOT NULL,
    code        TEXT NOT NULL,
    state       TEXT NOT NULL DEFAULT '{}',
    status      TEXT NOT NULL DEFAULT 'active',
    last_error  TEXT,
    created_at  INTEGER NOT NULL,
    command_id  INTEGER
  );
  CREATE TABLE commands (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         INTEGER NOT NULL,
    channel_id TEXT NOT NULL,
    text       TEXT NOT NULL,
    code       TEXT NOT NULL DEFAULT '[]',
    outcome    TEXT,
    status     TEXT NOT NULL DEFAULT 'running'
  );
  CREATE TABLE kv (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  `
  CREATE TABLE usage (
    id                 INTEGER PRIMARY KEY AUTOINCREMENT,
    at                 INTEGER NOT NULL,
    source             TEXT NOT NULL,
    command_id         INTEGER,
    task_id            TEXT,
    model              TEXT NOT NULL,
    input_tokens       INTEGER NOT NULL,
    output_tokens      INTEGER NOT NULL,
    cache_read_tokens  INTEGER NOT NULL DEFAULT 0,
    cache_write_tokens INTEGER NOT NULL DEFAULT 0,
    cost_usd           REAL NOT NULL
  );
  CREATE INDEX usage_at ON usage (at);
  CREATE INDEX usage_command ON usage (command_id);
  CREATE INDEX usage_task ON usage (task_id);
  `,
  `
  CREATE TABLE courtiers (
    user_id  TEXT PRIMARY KEY,
    name     TEXT NOT NULL,
    added_at INTEGER NOT NULL
  );
  ALTER TABLE tasks ADD COLUMN owner_id TEXT;
  ALTER TABLE commands ADD COLUMN user_id TEXT;
  `,
  `
  CREATE TABLE orders (
    name         TEXT PRIMARY KEY,
    description  TEXT NOT NULL,
    code         TEXT NOT NULL,
    created_at   INTEGER NOT NULL,
    uses         INTEGER NOT NULL DEFAULT 0,
    last_used_at INTEGER
  );
  `,
  // Seed the default "summary" order once; forgetting it later sticks.
  (db) => {
    db.query("INSERT OR IGNORE INTO orders (name, description, code, created_at) VALUES (?, ?, ?, ?)").run(
      SUMMARY_ORDER.name,
      SUMMARY_ORDER.description,
      SUMMARY_ORDER.code,
      Date.now(),
    );
  },
];

export function openDb(path: string): Database {
  const db = new Database(path, { create: true });
  db.exec("PRAGMA journal_mode = WAL;");
  migrate(db);
  return db;
}

export function migrate(db: Database): void {
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      const step = MIGRATIONS[v]!;
      if (typeof step === "string") db.exec(step);
      else step(db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}

export class Store {
  constructor(readonly db: Database) {}

  // --- kv ---
  kvGet<T = unknown>(key: string): T | undefined {
    const row = this.db.query("SELECT value FROM kv WHERE key = ?").get(key) as { value: string } | null;
    return row ? (JSON.parse(row.value) as T) : undefined;
  }
  kvSet(key: string, value: unknown): void {
    this.db
      .query("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
      .run(key, JSON.stringify(value ?? null));
  }
  kvDelete(key: string): void {
    this.db.query("DELETE FROM kv WHERE key = ?").run(key);
  }
  kvKeys(): string[] {
    return (this.db.query("SELECT key FROM kv ORDER BY key").all() as { key: string }[]).map((r) => r.key);
  }

  // --- tasks ---
  insertTask(t: { id: string; description: string; code: string; commandId: number | null; ownerId?: string | null }): void {
    this.db
      .query("INSERT INTO tasks (id, description, code, created_at, command_id, owner_id) VALUES (?, ?, ?, ?, ?, ?)")
      .run(t.id, t.description, t.code, Date.now(), t.commandId, t.ownerId ?? null);
  }
  getTask(id: string): TaskRow | null {
    return this.db.query("SELECT * FROM tasks WHERE id = ?").get(id) as TaskRow | null;
  }
  activeTasks(): TaskRow[] {
    return this.db.query("SELECT * FROM tasks WHERE status = 'active' ORDER BY created_at").all() as TaskRow[];
  }
  saveTaskState(id: string, state: unknown): void {
    this.db.query("UPDATE tasks SET state = ? WHERE id = ?").run(JSON.stringify(state ?? {}), id);
  }
  setTaskStatus(id: string, status: TaskStatus, lastError: string | null = null): void {
    this.db.query("UPDATE tasks SET status = ?, last_error = ? WHERE id = ?").run(status, lastError, id);
  }

  // --- commands ---
  insertCommand(channelId: string, text: string, userId: string | null = null): number {
    const row = this.db
      .query("INSERT INTO commands (at, channel_id, text, user_id) VALUES (?, ?, ?, ?) RETURNING id")
      .get(Date.now(), channelId, text, userId) as { id: number };
    return row.id;
  }
  appendCommandCode(id: number, entry: CodeEntry): void {
    const row = this.db.query("SELECT code FROM commands WHERE id = ?").get(id) as { code: string } | null;
    if (!row) return;
    const list = JSON.parse(row.code) as unknown[];
    list.push(entry);
    this.db.query("UPDATE commands SET code = ? WHERE id = ?").run(JSON.stringify(list), id);
  }
  finishCommand(id: number, status: CommandStatus, outcome: string): void {
    this.db.query("UPDATE commands SET status = ?, outcome = ? WHERE id = ?").run(status, outcome, id);
  }
  getCommand(id: number): CommandRow | null {
    return this.db.query("SELECT * FROM commands WHERE id = ?").get(id) as CommandRow | null;
  }
  recentCommands(limit: number): CommandRow[] {
    return this.db.query("SELECT * FROM commands ORDER BY id DESC LIMIT ?").all(limit) as CommandRow[];
  }

  // --- courtiers ---
  addCourtier(userId: string, name: string): boolean {
    const result = this.db
      .query("INSERT INTO courtiers (user_id, name, added_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET name = excluded.name")
      .run(userId, name, Date.now());
    return result.changes > 0;
  }
  removeCourtier(userId: string): boolean {
    return this.db.query("DELETE FROM courtiers WHERE user_id = ?").run(userId).changes > 0;
  }
  isCourtier(userId: string): boolean {
    return !!this.db.query("SELECT 1 FROM courtiers WHERE user_id = ?").get(userId);
  }
  getCourtier(userId: string): CourtierRow | null {
    return this.db.query("SELECT * FROM courtiers WHERE user_id = ?").get(userId) as CourtierRow | null;
  }
  courtiers(): CourtierRow[] {
    return this.db.query("SELECT * FROM courtiers ORDER BY added_at").all() as CourtierRow[];
  }

  // --- orders ---
  /** Saves an order, replacing any with the same name. Returns true if it replaced one. */
  saveOrder(o: { name: string; description: string; code: string }): boolean {
    const existed = !!this.getOrder(o.name);
    this.db
      .query(
        `INSERT INTO orders (name, description, code, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(name) DO UPDATE SET description = excluded.description, code = excluded.code`,
      )
      .run(o.name, o.description, o.code, Date.now());
    return existed;
  }
  getOrder(name: string): OrderRow | null {
    return this.db.query("SELECT * FROM orders WHERE name = ?").get(name.toLowerCase()) as OrderRow | null;
  }
  orders(): OrderRow[] {
    return this.db.query("SELECT * FROM orders ORDER BY name").all() as OrderRow[];
  }
  deleteOrder(name: string): boolean {
    return this.db.query("DELETE FROM orders WHERE name = ?").run(name.toLowerCase()).changes > 0;
  }
  markOrderUsed(name: string): void {
    this.db.query("UPDATE orders SET uses = uses + 1, last_used_at = ? WHERE name = ?").run(Date.now(), name);
  }

  // --- usage ---
  recordUsage(u: UsageInput): void {
    this.db
      .query(
        `INSERT INTO usage (at, source, command_id, task_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(Date.now(), u.source, u.commandId ?? null, u.taskId ?? null, u.model, u.inputTokens, u.outputTokens, u.cacheReadTokens, u.cacheWriteTokens, u.costUsd);
  }
  usageSince(sinceMs: number): UsageTotals {
    return this.db
      .query(
        `SELECT COUNT(*) AS calls, COALESCE(SUM(input_tokens + cache_read_tokens + cache_write_tokens), 0) AS input,
                COALESCE(SUM(output_tokens), 0) AS output, COALESCE(SUM(cost_usd), 0) AS cost
         FROM usage WHERE at >= ?`,
      )
      .get(sinceMs) as UsageTotals;
  }
  /** Cost per command, counting both the decree itself and ctx.ai calls it made directly. */
  commandCosts(ids: number[]): Map<number, number> {
    if (!ids.length) return new Map();
    const rows = this.db
      .query(`SELECT command_id AS id, SUM(cost_usd) AS cost FROM usage WHERE command_id IN (${ids.map(() => "?").join(",")}) GROUP BY command_id`)
      .all(...ids) as { id: number; cost: number }[];
    return new Map(rows.map((r) => [r.id, r.cost]));
  }
  topCommands(limit: number): { id: number; text: string; cost: number }[] {
    return this.db
      .query(
        `SELECT c.id, c.text, SUM(u.cost_usd) AS cost FROM usage u JOIN commands c ON c.id = u.command_id
         GROUP BY c.id ORDER BY cost DESC LIMIT ?`,
      )
      .all(limit) as { id: number; text: string; cost: number }[];
  }
  topTasks(limit: number): { id: string; description: string; calls: number; cost: number }[] {
    return this.db
      .query(
        `SELECT t.id, t.description, COUNT(*) AS calls, SUM(u.cost_usd) AS cost FROM usage u JOIN tasks t ON t.id = u.task_id
         GROUP BY t.id ORDER BY cost DESC LIMIT ?`,
      )
      .all(limit) as { id: string; description: string; calls: number; cost: number }[];
  }

  /** Names of tables created by generated code (the `x_` namespace). */
  customTables(): string[] {
    return (
      this.db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'x\\_%' ESCAPE '\\' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((r) => r.name);
  }
}
