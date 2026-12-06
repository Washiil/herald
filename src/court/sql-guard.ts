import type { Database } from "bun:sqlite";
import { CORE_TABLES } from "../db/schema.ts";
import { CourtierForbiddenError } from "./requester.ts";

const CORE_TABLE = new RegExp(`\\b(${CORE_TABLES.join("|")})\\b`, "i");
const FORBIDDEN_SQL = /\b(drop|alter|attach|detach|pragma|vacuum)\b/i;
/** Database methods that take SQL text and so must be checked. */
const SQL_METHODS = new Set(["query", "prepare", "exec", "run"]);

/** Rejects SQL that touches Herald's own tables or changes schema. */
export function checkCourtierSql(sql: string): void {
  if (CORE_TABLE.test(sql)) throw new CourtierForbiddenError("touching Herald's own tables");
  if (FORBIDDEN_SQL.test(sql)) throw new CourtierForbiddenError("dropping, altering or attaching databases");
}

/** The database as a courtier's code sees it: x_ tables only, no schema changes. */
export function courtierDb(db: Database): Database {
  return new Proxy(db, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      if (typeof prop !== "string" || !SQL_METHODS.has(prop)) return value.bind(target);
      return (sql: string, ...rest: unknown[]) => {
        checkCourtierSql(String(sql));
        return (value as (...a: unknown[]) => unknown).call(target, sql, ...rest);
      };
    },
  });
}
