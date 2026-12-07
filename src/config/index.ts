import "./env.ts";
import { resolve } from "node:path";

/** The herald/ directory, so relative paths don't depend on where the bot is started. */
const ROOT = resolve(import.meta.dir, "../..");

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name}: set it in herald/.env (see .env.example)`);
  return value;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export const config = {
  discordToken: () => required("DISCORD_TOKEN"),
  monarchId: () => required("MONARCH_ID"),
  model: process.env.HERALD_MODEL || "claude-opus-5-5",
  effort: (process.env.HERALD_EFFORT || "medium") as Effort,
  dbPath: resolve(ROOT, process.env.HERALD_DB || "herald.db"),
  /** The monarch's own system prompt, read once at startup. */
  promptPath: resolve(ROOT, process.env.HERALD_PROMPT || "prompt.md"),
  safeMode: process.env.HERALD_SAFE_MODE === "1",
  /** The server that DM decrees act on. Optional when Herald is in a single server. */
  guildId: process.env.HERALD_GUILD_ID || undefined,
};
