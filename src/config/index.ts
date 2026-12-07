import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { z } from "zod";
import type { LogLevel } from "../util/log.ts";
import { loadEnv } from "./env.ts";
import { type Effort, settingsSchema } from "./schema.ts";

export type { Effort } from "./schema.ts";

/** The herald/ directory, so relative paths don't depend on where the bot is started. */
export const ROOT = resolve(import.meta.dir, "../..");

/** Everything Herald is configured with, validated once at startup. */
export interface Config {
  discordToken: string;
  monarchId: string;
  model: string;
  effort: Effort;
  /** The server that DM decrees act on. Optional when Herald is in a single server. */
  guildId: string | undefined;
  dbPath: string;
  /** The monarch's own system prompt, read once at startup. */
  promptPath: string;
  safeMode: boolean;
  logLevel: LogLevel;
  /** Channels blocked when the database is first created. */
  blockedByDefault: string[];
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

type Env = Record<string, string | undefined>;

/** One line per problem, named by its setting ("channels.blocked_by_default.0"). */
function describeIssue(issue: z.core.$ZodIssue): string[] {
  const at = (key: PropertyKey[]) => key.join(".");
  if (issue.code === "unrecognized_keys") return issue.keys.map((k) => `- ${at([...issue.path, k])}: not a setting Herald knows`);
  return [`- ${at(issue.path) || "(file)"}: ${issue.message}`];
}

/** Builds the config from herald.toml's text and the environment, listing every problem at once. */
export function parseConfig(toml: string, env: Env, root = ROOT): Config {
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(toml);
  } catch (err) {
    throw new ConfigError(`herald.toml isn't valid TOML: ${err instanceof Error ? err.message : String(err)}`);
  }
  const parsed = settingsSchema.safeParse(raw);
  const problems = parsed.success ? [] : parsed.error.issues.flatMap(describeIssue);
  if (!env.DISCORD_TOKEN) problems.push("- DISCORD_TOKEN: missing; set it in .env (see .env.example)");
  if (!parsed.success || problems.length) throw new ConfigError(`Herald's configuration has problems:\n${problems.join("\n")}`);

  const s = parsed.data;
  return {
    discordToken: env.DISCORD_TOKEN!,
    monarchId: s.monarch_id,
    model: s.model,
    effort: s.effort,
    guildId: s.guild_id || undefined,
    dbPath: resolve(root, s.db),
    promptPath: resolve(root, s.prompt),
    safeMode: s.safe_mode || env.HERALD_SAFE_MODE === "1", // the env override is for recovering from a task that hangs boot
    logLevel: s.log_level,
    blockedByDefault: s.channels.blocked_by_default,
  };
}

/** Loads .env (secrets) and herald.toml (settings, or HERALD_CONFIG) from the project root. */
export function loadConfig(root = ROOT): Config {
  loadEnv(resolve(root, ".env"));
  const path = resolve(root, process.env.HERALD_CONFIG || "herald.toml");
  if (!existsSync(path)) throw new ConfigError(`No config at ${path}. Copy herald.example.toml to herald.toml and fill in monarch_id.`);
  return parseConfig(readFileSync(path, "utf8"), process.env, root);
}
