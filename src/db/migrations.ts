import { Database } from "bun:sqlite";
import { NO_SEEDS, type Seeds } from "./seeds.ts";

/** A schema step: SQL to run, or a function for data changes (given the seeds a fresh database starts with). */
type Migration = string | ((db: Database, seeds: Seeds) => void);

/**
 * Before Claude reported how a decree ended, Herald read it from a "FAILED:" line, and every refusal counted as a
 * failure. This relabels those decrees by their outcome's words: refusals by rule (Claude's safety classifiers or its
 * own "I won't", courtier limits, the monarch's standing instructions) as declined, and successes misread from
 * "FAILED: no." or "FAILED: nothing to report." as ok. Only failed decrees change, and every match is case-sensitive.
 *
 * It's shipped as a migration (in MIGRATIONS, by name so its test can run it): never edit it, even to tidy it up, since
 * databases it already ran on won't run it again. To relabel more, append a new migration.
 */
export function relabelGuessedOutcomes(db: Database): void {
  const where = {
    /** The outcome starts with the words. */
    start: "substr(outcome, 1, length($words)) = $words",
    /** The words are anywhere in it: a courtier limit is often named mid-sentence ("…, and only the monarch may lift it"). */
    anywhere: "instr(outcome, $words) > 0",
  };
  const rules: [to: "declined" | "ok", match: keyof typeof where, words: string][] = [
    ["declined", "start", "The herald declines this decree"],
    ["declined", "anywhere", "only the monarch may"],
    ["declined", "start", "Herald doesn't discuss itself"],
    ["declined", "start", "details of the host stay private"],
    ["declined", "start", "I won't "],
    ["ok", "start", "no. "],
    ["ok", "start", "no, "],
    ["ok", "start", "nothing to report"],
  ];
  for (const [to, match, words] of rules) {
    db.query(`UPDATE commands SET status = $to WHERE status = 'error' AND ${where[match]}`).run({ $to: to, $words: words });
  }
}

/** Each entry upgrades the schema by one version; never edit a shipped entry, append a new one. */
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
  // Seeded the default orders (dropped since); kept, empty, so later versions keep their numbers.
  () => {},

  `
  CREATE TABLE blocked_channels (
    channel_id TEXT PRIMARY KEY,
    name       TEXT,
    added_at   INTEGER NOT NULL
  );
  `,
  // Block the configured channels once; unblocking them later sticks.
  (db, seeds) => {
    const insert = db.query("INSERT OR IGNORE INTO blocked_channels (channel_id, added_at) VALUES (?, ?)");
    for (const id of seeds.blockedChannels) insert.run(id, Date.now());
  },

  `
  ALTER TABLE commands ADD COLUMN message_id TEXT;
  CREATE INDEX commands_message ON commands (message_id);
  `,
  // The server each decree acted on and each task belongs to. Older rows get theirs at boot (Herald.scopeOlderRows).
  `
  ALTER TABLE commands ADD COLUMN guild_id TEXT;
  ALTER TABLE tasks ADD COLUMN guild_id TEXT;
  CREATE INDEX commands_guild ON commands (guild_id, id);
  `,
  // Who saved each order: a courtier's id, or null for the monarch. Orders from before count as the monarch's.
  `
  ALTER TABLE orders ADD COLUMN owner_id TEXT;
  `,
  // Herald's own bookkeeping, kept out of the kv store generated code uses (e.g. the task being restored at boot).
  `
  CREATE TABLE herald_state (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // How often each task has run and when it ended, for the tasks list. Older tasks start from zero.
  `
  ALTER TABLE tasks ADD COLUMN runs INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE tasks ADD COLUMN last_run_at INTEGER;
  ALTER TABLE tasks ADD COLUMN ended_at INTEGER;
  `,
  // Every DM and @mention addressed to Herald, heard or ignored, for the admin panel's inbox. Pruned after a while.
  `
  CREATE TABLE inbound_messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         INTEGER NOT NULL,
    user_id    TEXT NOT NULL,
    user_name  TEXT NOT NULL,
    guild_id   TEXT,
    channel_id TEXT NOT NULL,
    is_dm      INTEGER NOT NULL,
    text       TEXT NOT NULL,
    handled_as TEXT NOT NULL,
    command_id INTEGER
  );
  CREATE INDEX inbound_at ON inbound_messages (at);
  CREATE INDEX inbound_user ON inbound_messages (user_id, at);
  `,
  // For the admin panel: each user's decrees, and the message that gave a decree.
  `
  CREATE INDEX commands_user ON commands (user_id, id);
  CREATE INDEX inbound_command ON inbound_messages (command_id);
  `,
  // The inbox pages one user's messages by id (the order they were logged), not by time.
  `
  DROP INDEX inbound_user;
  CREATE INDEX inbound_user ON inbound_messages (user_id, id);
  `,
  // Every DM Herald sends, whatever sent it (a reply, a notice, a task's code), so a user's timeline shows both sides. Pruned with the inbox.
  `
  CREATE TABLE outbound_dms (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         INTEGER NOT NULL,
    user_id    TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    text       TEXT NOT NULL,
    files      INTEGER NOT NULL
  );
  CREATE INDEX outbound_dms_at ON outbound_dms (at);
  CREATE INDEX outbound_dms_user ON outbound_dms (user_id, id);
  `,
  // The admin panel's Studio: one task being built with Claude (its draft code, the task's live code the draft last matched,
  // the linked task once it has one, and the model it's asked with, null for Herald's own), and the conversation about it.
  // Deleting a session never touches its task.
  `
  CREATE TABLE studio_sessions (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    task_id    TEXT,
    title      TEXT NOT NULL,
    guild_id   TEXT,
    model      TEXT,
    effort     TEXT,
    draft      TEXT NOT NULL,
    base       TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX studio_sessions_updated ON studio_sessions (updated_at);
  CREATE INDEX studio_sessions_task ON studio_sessions (task_id, updated_at);
  CREATE TABLE studio_messages (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    at         INTEGER NOT NULL,
    role       TEXT NOT NULL,
    text       TEXT NOT NULL,
    code       TEXT,
    cost_usd   REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX studio_messages_session ON studio_messages (session_id, id);
  `,
  // How each Studio reply ended (done, or stopped part way by the monarch, or failed), and the model that wrote it.
  `
  ALTER TABLE studio_messages ADD COLUMN status TEXT NOT NULL DEFAULT 'done';
  ALTER TABLE studio_messages ADD COLUMN model TEXT;
  `,
  // What a Studio reply looked up while writing (channels, members by name, …), as a JSON list of short labels.
  `
  ALTER TABLE studio_messages ADD COLUMN lookups TEXT;
  `,
  // A Studio session builds a task or an order; an order's session is linked to it by name once it's saved.
  `
  ALTER TABLE studio_sessions ADD COLUMN kind TEXT NOT NULL DEFAULT 'task';
  ALTER TABLE studio_sessions ADD COLUMN order_name TEXT;
  CREATE INDEX studio_sessions_order ON studio_sessions (order_name, updated_at);
  `,
  // Decrees whose outcome was read from Claude's words: refusals declined, misread successes ok.
  relabelGuessedOutcomes,
  // Orders go: their table, the Studio's order sessions with their chats, and a session's link to an order by name. A message
  // that cast an order was logged with its command row, as a decree's is, so it now reads as one.
  `
  DROP TABLE orders;
  DELETE FROM studio_messages WHERE session_id IN (SELECT id FROM studio_sessions WHERE kind = 'order');
  DELETE FROM studio_sessions WHERE kind = 'order';
  DROP INDEX studio_sessions_order;
  ALTER TABLE studio_sessions DROP COLUMN order_name;
  UPDATE inbound_messages SET handled_as = 'decree' WHERE handled_as = 'order';
  `,
  // Statuses code puts on members (ctx.status), one per server, member and name, until they're cleared or expire.
  `
  CREATE TABLE herald_statuses (
    guild_id   TEXT NOT NULL,
    user_id    TEXT NOT NULL,
    name       TEXT NOT NULL,
    set_at     INTEGER NOT NULL,
    expires_at INTEGER,
    by_user    TEXT NOT NULL,
    by_task    TEXT,
    PRIMARY KEY (guild_id, user_id, name)
  );
  CREATE INDEX herald_statuses_expiry ON herald_statuses (expires_at) WHERE expires_at IS NOT NULL;
  CREATE INDEX herald_statuses_name ON herald_statuses (guild_id, name);
  `,
  // A decree a task issued (ctx.decree) names that task; a task whose code such a decree wrote names it too, for good: its
  // own ctx.decree never works, so tasks can't set off decrees in a chain.
  `
  ALTER TABLE commands ADD COLUMN task_id TEXT;
  CREATE INDEX commands_task ON commands (task_id, id) WHERE task_id IS NOT NULL;
  ALTER TABLE tasks ADD COLUMN written_by_task TEXT;
  `,
  // Notes Herald keeps on people (what they said about themselves), a few each, per person in this server.
  `
  CREATE TABLE herald_notes (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL,
    text       TEXT NOT NULL,
    at         INTEGER NOT NULL,
    by_user    TEXT NOT NULL,
    command_id INTEGER
  );
  CREATE INDEX herald_notes_user ON herald_notes (user_id, id);
  `,
  // Whose each Studio session is (a courtier's id; null for the monarch's, as every earlier one is), and who each Claude call
  // the admin panel made was for (null in older rows, which are charged as before).
  `
  ALTER TABLE studio_sessions ADD COLUMN user_id TEXT;
  ALTER TABLE usage ADD COLUMN user_id TEXT;
  `,
  // The task whose command (task.command) a message addressed to Herald was, which answered it instead of a decree.
  `
  ALTER TABLE inbound_messages ADD COLUMN task_id TEXT;
  `,
  // The powers the monarch grants each courtier beyond every courtier's limits (court/powers.ts), as a JSON list of their
  // keys: none, for every courtier, until granted. They're kept on the courtier's row, so dismissing them takes their powers
  // too, and appointing them again starts with none.
  `
  ALTER TABLE courtiers ADD COLUMN powers TEXT NOT NULL DEFAULT '[]';
  `,
];

/** Opens (or creates) the database and brings its schema up to date. `seeds` fill a fresh one. */
export function openDb(path: string, seeds: Seeds = NO_SEEDS): Database {
  const db = new Database(path, { create: true });
  try {
    const version = schemaVersion(db);
    db.exec("PRAGMA journal_mode = WAL;");
    applyMigrations(db, seeds, version, MIGRATIONS.length);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

/** Brings the schema up to version `to`: every migration by default (tests stop earlier to make an older database). */
export function migrate(db: Database, seeds: Seeds = NO_SEEDS, to = MIGRATIONS.length): void {
  applyMigrations(db, seeds, schemaVersion(db), to);
}

/** Check before changing even the journal mode. An older release cannot safely downgrade a newer database. */
function schemaVersion(db: Database): number {
  const { user_version } = db.query("PRAGMA user_version").get() as { user_version: number };
  if (user_version < 0 || user_version > MIGRATIONS.length)
    throw Error(`Unsupported database version ${user_version}. This release supports versions 0 to ${MIGRATIONS.length}.`);
  return user_version;
}

function applyMigrations(db: Database, seeds: Seeds, from: number, to: number): void {
  for (let v = from; v < to; v++) {
    db.transaction(() => {
      const step = MIGRATIONS[v]!;
      if (typeof step === "string") db.exec(step);
      else step(db, seeds);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    })();
  }
}
