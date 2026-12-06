import { Database } from "bun:sqlite";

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
}

export interface CommandRow {
  id: number;
  at: number;
  channel_id: string;
  text: string;
  code: string; // JSON array of { tool, description, code }
  outcome: string | null;
  status: CommandStatus;
}

export const CORE_TABLES = ["tasks", "commands", "kv"] as const;

/** Each entry upgrades the schema by one version; never edit a shipped entry, append a new one. */
const MIGRATIONS: string[] = [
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
      db.exec(MIGRATIONS[v]!);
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
  insertTask(t: { id: string; description: string; code: string; commandId: number | null }): void {
    this.db
      .query("INSERT INTO tasks (id, description, code, created_at, command_id) VALUES (?, ?, ?, ?, ?)")
      .run(t.id, t.description, t.code, Date.now(), t.commandId);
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
  insertCommand(channelId: string, text: string): number {
    const row = this.db
      .query("INSERT INTO commands (at, channel_id, text) VALUES (?, ?, ?) RETURNING id")
      .get(Date.now(), channelId, text) as { id: number };
    return row.id;
  }
  appendCommandCode(id: number, entry: { tool: string; description: string; code: string }): void {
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

  /** Names of tables created by generated code (the `x_` namespace). */
  customTables(): string[] {
    return (
      this.db.query("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'x\\_%' ESCAPE '\\' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((r) => r.name);
  }
}
