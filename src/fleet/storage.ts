import { Database } from "bun:sqlite";
import { existsSync, linkSync, mkdirSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { openDb } from "../db/index.ts";
import { isDiscordId } from "../util/snowflake.ts";

export function guildPath(root: string, id: string) {
  if (!isDiscordId(id)) throw Error("Invalid guild ID");
  return join(root, "guilds", id, "herald.db");
}
export function guildDb(path: string, id: string, blockedChannels: string[] = []) {
  mkdirSync(dirname(path), { recursive: true });
  const db = openDb(path, { blockedChannels });
  db.run("INSERT OR IGNORE INTO herald_state(key,value) VALUES ('guild',?)", [id]);
  if ((db.query("SELECT value FROM herald_state WHERE key='guild'").get() as { value: string }).value !== id) {
    db.close();
    throw Error("Wrong guild database");
  }
  return db;
}
/** The host's registry: each server Herald has run for, the legacy file it was migrated from, and whether the monarch stopped it. */
export function registry(root: string) {
  mkdirSync(root, { recursive: true });
  const db = new Database(join(root, "herald.db"), { create: true });
  db.run("CREATE TABLE IF NOT EXISTS guilds(id TEXT PRIMARY KEY,legacy TEXT UNIQUE)");
  // Added after the table: a registry made before it gains the column, every server running.
  const columns = db.query("PRAGMA table_info(guilds)").all() as { name: string }[];
  if (!columns.some((c) => c.name === "stopped")) db.run("ALTER TABLE guilds ADD COLUMN stopped INTEGER NOT NULL DEFAULT 0");
  return db;
}
export function migrateLegacy(source: string, root: string, id: string) {
  const target = guildPath(root, id);
  if (source === join(root, "herald.db")) throw Error("Legacy file and registry must have different paths");
  const meta = registry(root);
  if (existsSync(target) || meta.query("SELECT id FROM guilds WHERE legacy=? OR id=?").get(source, id))
    throw Error("Destination exists or source already migrated");
  mkdirSync(dirname(target), { recursive: true });
  const backup = `${source}.backup.db`;
  if (existsSync(backup)) throw Error("Backup exists");
  const old = new Database(source, { readonly: true });
  old.run("VACUUM INTO ?", [backup]);
  old.close();
  const tmp = `${target}.staging.db`;
  const copy = new Database(backup, { readonly: true });
  copy.run("VACUUM INTO ?", [tmp]);
  copy.close();
  const db = guildDb(tmp, id);
  db.transaction(() => {
    const foreign = db
      .query(
        "SELECT id,guild_id FROM tasks WHERE guild_id IS NOT NULL AND guild_id<>? OR command_id IN (SELECT id FROM commands WHERE guild_id<>?)",
      )
      .all(id, id);
    for (const row of foreign as { id: string }[]) {
      console.warn("Foreign task requires review", row);
      db.run("UPDATE tasks SET status='error',last_error='Review foreign guild references' WHERE id=? AND status='active'", [row.id]);
    }
    for (const table of ["tasks", "commands", "inbound_messages", "studio_sessions"]) db.run(`UPDATE ${table} SET guild_id=?`, [id]);
    // Preserve every status even when two original guilds used the same member/name key.
    const collisions = db.query("SELECT * FROM herald_statuses GROUP BY user_id,name HAVING count(*)>1").all();
    if (collisions.length) {
      db.run("CREATE TABLE legacy_herald_statuses AS SELECT * FROM herald_statuses");
      db.run("DELETE FROM herald_statuses WHERE rowid NOT IN (SELECT max(rowid) FROM herald_statuses GROUP BY user_id,name)");
      console.warn("Duplicate status histories retained in legacy_herald_statuses");
    }
    db.run("UPDATE herald_statuses SET guild_id=?", [id]);
  })();
  if (JSON.stringify(db.query("PRAGMA integrity_check").values()) !== '[["ok"]]') throw Error("Integrity check failed");
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
  linkSync(tmp, target);
  unlinkSync(tmp);
  meta.run("INSERT INTO guilds(id,legacy) VALUES (?,?)", [id, source]);
  meta.close();
}
