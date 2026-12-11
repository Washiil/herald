import type { Database, Statement } from "bun:sqlite";
import { CORE_TABLES } from "../db/schema.ts";
import { CourtierForbiddenError } from "./requester.ts";

const CORE_TABLE = new RegExp(`\\b(${CORE_TABLES.join("|")})\\b`, "i");
const FORBIDDEN_SQL = /\b(drop|alter|attach|detach|pragma|vacuum)\b/i;

/** Rejects SQL that touches Herald's own tables or changes schema. */
export function checkCourtierSql(sql: string): void {
  if (CORE_TABLE.test(sql)) throw new CourtierForbiddenError("touching Herald's own tables");
  if (FORBIDDEN_SQL.test(sql)) throw new CourtierForbiddenError("dropping, altering or attaching databases");
}

type Bindings = unknown[];

/**
 * A statement as a courtier's code gets it: what runs it, its columns, and for...of over its rows (as a Statement is
 * iterable). Nothing in it leads back to the database.
 */
function statementFor(st: Statement): object {
  return Object.freeze(
    Object.create(null, {
      all: { value: (...p: Bindings) => st.all(...(p as [])) },
      get: { value: (...p: Bindings) => st.get(...(p as [])) },
      run: { value: (...p: Bindings) => st.run(...(p as [])) },
      values: { value: (...p: Bindings) => st.values(...(p as [])) },
      iterate: { value: (...p: Bindings) => st.iterate(...(p as [])) },
      finalize: { value: () => st.finalize() },
      columnNames: { get: () => [...st.columnNames] },
      [Symbol.iterator]: { value: () => st.iterate() },
    }),
  );
}

/**
 * The database as a courtier's code sees it: x_ tables only, no schema changes. It's Herald's own connection behind a
 * facade that names what may be used, and nothing else: query, prepare, run and exec (their SQL checked as it
 * runs), transaction, and inTransaction. Any other name throws (close, serialize, filename, loadExtension, the
 * Database class itself, hooks on Herald's own writes, and whatever bun:sqlite adds later), as does changing the
 * facade. query prepares a fresh statement rather than taking query's cached one, which Herald's own identical SQL
 * would share. A courtier may read sqlite_master and the pragma_* table functions, deliberately: schema, no data.
 */
export function courtierDb(db: Database, monarch = false): Database {
  const checked = (sql: unknown) => {
    const text = String(sql); // once: what's checked is what runs, whatever the code's sql turns into a second time
    if (!monarch) checkCourtierSql(text);
    if (/\b(attach|detach|vacuum|pragma|load_extension|readfile|writefile)\b/i.test(text))
      throw Error("SQL outside guild database refused");
    return text;
  };
  const prepared = (sql: unknown, ...p: Bindings) => statementFor(db.prepare(checked(sql), ...(p as [])));
  const ran = (sql: unknown, ...p: Bindings) => {
    const { changes, lastInsertRowid } = db.run(checked(sql), ...(p as []));
    return { changes, lastInsertRowid };
  };
  /** Bun's own transaction function carries the database (.database): a courtier gets one that only calls it. */
  const transaction = (fn: (...a: Bindings) => unknown) => {
    const tx = db.transaction(fn);
    const call =
      (run: (...a: Bindings) => unknown) =>
      (...a: Bindings) =>
        run(...a);
    return Object.freeze(
      Object.assign(call(tx), { deferred: call(tx.deferred), immediate: call(tx.immediate), exclusive: call(tx.exclusive) }),
    );
  };
  // Plain, writable properties on no prototype: the proxy is the only way to them, and its traps refuse every change
  // (an assignment ends in defineProperty), loudly even in sloppy code.
  const facade: Record<string, unknown> = Object.assign(Object.create(null), {
    query: prepared,
    prepare: prepared,
    run: ran,
    exec: ran,
    transaction,
  });
  Object.defineProperty(facade, "inTransaction", { get: () => db.inTransaction, enumerable: true, configurable: true });
  const refused = (what: string) => {
    throw new CourtierForbiddenError(what);
  };
  return new Proxy(facade, {
    get(target, prop) {
      // A symbol (inspection, toPrimitive), and what await and JSON look for, read as nothing.
      if (typeof prop === "symbol" || prop === "then" || prop === "toJSON") return undefined;
      if (Object.hasOwn(target, prop)) return Reflect.get(target, prop);
      return refused(`using ctx.db.${prop}`);
    },
    // Changing it (setting a property comes here too) or its prototype.
    defineProperty: () => refused("changing the database object"),
    deleteProperty: () => refused("changing the database object"),
    setPrototypeOf: () => refused("changing the database object"),
  }) as unknown as Database;
}
