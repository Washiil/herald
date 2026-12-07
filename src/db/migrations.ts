import { Database } from "bun:sqlite";
import { SUMMARY_ORDER } from "../orders/summary.ts";

/** Each entry upgrades the schema by one version; never edit a shipped entry, append a new one. */
/** A schema step: SQL to run, or a function for data changes. */
type Migration = string | ((db: Database) => void);

const MIGRATIONS: Migration[] = [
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
  `
  CREATE TABLE blocked_channels (
    channel_id TEXT PRIMARY KEY,
    name       TEXT,
    added_at   INTEGER NOT NULL
  );
  `,
  // Block the server's serious channels by default, once; unblocking them later sticks.
  (db) => {
    const insert = db.query("INSERT OR IGNORE INTO blocked_channels (channel_id, added_at) VALUES (?, ?)");
    for (const id of ["1494015869431451728", "1545429716436262983"]) insert.run(id, Date.now());
  },
  `
  ALTER TABLE commands ADD COLUMN message_id TEXT;
  CREATE INDEX commands_message ON commands (message_id);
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
      const step = MIGRATIONS[v]!;
      if (typeof step === "string") db.exec(step);
      else step(db);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}
