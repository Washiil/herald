import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import type { Subprocess } from "bun";
import { fence } from "../../agent/index.ts";

/** The script that runs the queries. */
const CHILD = fileURLToPath(new URL("./sql-child.ts", import.meta.url));

/** A query's result: its columns and rows (values JSON can carry), and whether rows were left out. */
export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  truncated: boolean;
}

export interface SqlRequest {
  id: number;
  sql: string;
  dbPath: string;
  maxRows: number;
}

export type SqlReply = { id: number; ok: true; result: QueryResult } | { id: number; ok: false; error: string };

const DEFAULT_TIMEOUT_MS = 5000;
const MAX_ROWS = 200;
/** The most of a result Claude is shown. */
const MAX_RESULT_CHARS = 20_000;

/**
 * The tables a courtier's questions may not read: everyone's Studio drafts and chats. Everything else Ask reaches, the
 * court already reads in the panel.
 */
export const COURTIER_HIDDEN_TABLES = ["studio_sessions", "studio_messages"] as const;
/**
 * What reads the schema, theirs included, even without naming them (a name can be built from pieces): closed to a courtier's
 * questions too, which get the schema (all but those tables) in their prompt instead. The pragma_ table functions
 * (pragma_table_info, pragma_table_list, pragma_index_list...) are closed as a family.
 */
export const SCHEMA_READERS = ["sqlite_master", "sqlite_schema", "sqlite_temp_master", "sqlite_temp_schema", "dbstat", "pragma_*"] as const;
/** Any of them named as a whole word, quoted or not, as the courtier SQL guard finds Herald's own tables. */
const HIDDEN = new RegExp(
  `\\b(${[...COURTIER_HIDDEN_TABLES, ...SCHEMA_READERS].map((name) => name.replace("*", "\\w+")).join("|")})\\b`,
  "i",
);

/** Whose question a query answers: a courtier's may read less (COURTIER_HIDDEN_TABLES, SCHEMA_READERS). */
export interface SqlAsker {
  courtier?: boolean;
}

/**
 * Why `sql` won't be run, or null if it may be: one statement, a SELECT (or WITH ... SELECT), no
 * ATTACH or PRAGMA, and for a courtier none of COURTIER_HIDDEN_TABLES or SCHEMA_READERS. A cheap check on top of the
 * read-only connection, which refuses writes anyway.
 */
export function refuseSql(sql: string, { courtier = false }: SqlAsker = {}): string | null {
  const statement = sql.trim().replace(/;\s*$/, "");
  if (!/^(select|with)\b/i.test(statement)) return "Only a SELECT (or WITH ... SELECT) statement may be run.";
  if (statement.includes(";")) return "Only one statement may be run at a time.";
  if (/\b(attach|detach|pragma)\b/i.test(statement)) return "ATTACH, DETACH and PRAGMA aren't allowed.";
  if (courtier && HIDDEN.test(statement))
    return `A courtier's question can't read the Studio's sessions and chats (${COURTIER_HIDDEN_TABLES.join(", ")}), nor read the schema (${SCHEMA_READERS.join(", ")}): use the schema given.`;
  return null;
}

/**
 * Runs read-only SQL for the admin AI in a child process (sql-child.ts). A query that runs past
 * `timeoutMs` has the process killed (a new one serves the next query), so nothing it does can freeze
 * Herald or keep its database locked. The process starts on first use, and again if it dies.
 * Concurrent requests share the one process, which answers them in turn, so a query that times out
 * also stops any queued behind it.
 */
export class SqlRunner {
  private child: Subprocess | undefined;
  /** Until the last killed process has exited (and so released its locks). */
  private exited: Promise<unknown> = Promise.resolve();
  private nextId = 0;
  private readonly pending = new Map<number, (reply: SqlReply) => void>();
  private readonly timeoutMs: number;

  constructor(
    private readonly dbPath: string,
    opts: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** The rows `sql` returns, at most MAX_ROWS of them. Throws with the reason if it's refused (for `asker`), fails or times out. */
  query(sql: string, asker: SqlAsker = {}): Promise<QueryResult> {
    const refused = refuseSql(sql, asker);
    if (refused) return Promise.reject(new Error(refused));
    const child = this.start();
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (this.child === child) this.restart(); // not a fresh process started since
        reject(new Error(`The query timed out after ${this.timeoutMs / 1000}s.`));
      }, this.timeoutMs);
      this.pending.set(id, (reply) => {
        clearTimeout(timer);
        if (reply.ok) resolve(reply.result);
        else reject(new Error(reply.error));
      });
      try {
        child.send({ id, sql, dbPath: this.dbPath, maxRows: MAX_ROWS } satisfies SqlRequest);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  /** The query process's id while one runs (for diagnostics and tests). */
  get pid(): number | undefined {
    return this.child?.pid;
  }

  /** Kills the process (queries still waiting fail) and waits until it, or one killed earlier, has exited. */
  async stop(): Promise<void> {
    this.restart();
    await this.exited;
  }

  private start(): Subprocess {
    if (this.child) return this.child;
    // None of Herald's secrets go to the process that runs AI-written SQL: no environment but the time
    // zone ('localtime' must match Herald's), no .env, and nothing picked up from the project's directory.
    const child = Bun.spawn([process.execPath, "--no-env-file", CHILD], {
      env: process.env.TZ ? { TZ: process.env.TZ } : {},
      cwd: tmpdir(),
      stdio: ["ignore", "inherit", "inherit"],
      serialization: "json",
      ipc: (reply: SqlReply) => {
        const settle = this.pending.get(reply.id);
        this.pending.delete(reply.id);
        settle?.(reply);
      },
    });
    child.unref(); // never what keeps Herald running
    // If it dies (crashed, or killed by the system), its queries fail and the next one starts a new process.
    void child.exited.then(() => {
      if (this.child === child) this.restart();
    });
    this.child = child;
    return child;
  }

  /** Drops the process (the next query starts a fresh one) and fails whatever it was still running. */
  private restart(): void {
    if (this.child) {
      this.child.kill();
      this.exited = this.child.exited;
    }
    this.child = undefined;
    for (const [id, settle] of this.pending) settle({ id, ok: false, error: "The query was stopped." });
    this.pending.clear();
  }
}

/** A result as Claude sees it: JSON in a data fence (it may hold anything people wrote), cut to fit. */
export function describeResult(result: QueryResult): string {
  let rows = result.rows;
  let json = JSON.stringify({ columns: result.columns, rows });
  while (json.length > MAX_RESULT_CHARS && rows.length > 1) {
    rows = rows.slice(0, Math.floor(rows.length / 2));
    json = JSON.stringify({ columns: result.columns, rows });
  }
  if (json.length > MAX_RESULT_CHARS) json = `${json.slice(0, MAX_RESULT_CHARS)}…`;
  const cut = result.truncated || rows.length < result.rows.length;
  const note = cut ? `\nShowing ${rows.length} rows; more were left out. Aggregate or add a LIMIT to see what matters.` : "";
  return `${fence("data", json)}${note}`;
}
