/**
 * Runs the admin AI's SQL in a child process, on its own read-only connection. A query that never
 * ends (a runaway recursive CTE, a huge join) blocks only this process, and the panel kills it after
 * a timeout. Killing a process, unlike terminating a worker thread, also releases the SQLite locks
 * its unfinished query held, so Herald's database is left as it was.
 */
import { Database, type Statement } from "bun:sqlite";
import type { SqlReply, SqlRequest } from "./sql.ts";

/** The most of one text value sent back, and of all of them together: a giant string must not reach Herald. */
const MAX_CELL_CHARS = 4000;
const MAX_TOTAL_CHARS = 1_000_000;
const CUT = " more characters]";

let db: Database | undefined;

function open(path: string): Database {
  const opened = new Database(path, { readonly: true, safeIntegers: true }); // snowflake ids keep every digit
  opened.exec("PRAGMA query_only = ON"); // belt and braces on top of the read-only open
  return opened;
}

/** A value JSON can carry, with long text cut short. */
function plain(value: unknown): unknown {
  // Integers come as bigints: a number when it's exact, else a string (Discord ids are past what a double holds).
  if (typeof value === "bigint") return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  if (value instanceof Uint8Array) return `<${value.byteLength} bytes>`;
  if (typeof value === "string" && value.length > MAX_CELL_CHARS) {
    return `${value.slice(0, MAX_CELL_CHARS)}…[${value.length - MAX_CELL_CHARS}${CUT}`;
  }
  return value;
}

/** Roughly how much room a value takes in the reply, and whether it was cut. */
const sizeOf = (value: unknown) => (typeof value === "string" ? value.length : 16);
const wasCut = (value: unknown) => typeof value === "string" && value.endsWith(CUT);

function run({ id, sql, dbPath, maxRows }: SqlRequest): SqlReply {
  let statement: Statement | undefined;
  try {
    db ??= open(dbPath);
    statement = db.prepare(sql);
    const columns = statement.columnNames;
    const rows: unknown[][] = [];
    let size = 0;
    let truncated = false;
    for (const row of statement.iterate() as Iterable<Record<string, unknown>>) {
      const values = columns.map((c) => plain(row[c]));
      size += values.reduce((sum: number, v) => sum + sizeOf(v), 0);
      if (rows.length === maxRows || size > MAX_TOTAL_CHARS) {
        truncated = true;
        break;
      }
      truncated ||= values.some(wasCut);
      rows.push(values);
    }
    return { id, ok: true, result: { columns, rows, truncated } };
  } catch (err) {
    // Not util/errors.ts's errorMessage: this process loads nothing of Herald's, to stay small and start fast.
    return { id, ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    statement?.finalize(); // a statement left mid-way would keep its read open
  }
}

process.on("message", (request: SqlRequest) => process.send!(run(request)));
process.on("disconnect", () => process.exit(0)); // Herald went away
