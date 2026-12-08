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
  admin: AdminConfig;
}

interface AdminSettings {
  host: string;
  port: number;
  /** How long the inbound log is kept; applies even with the panel off. */
  inboxRetentionDays: number;
}

/** The admin panel's settings. Only an enabled panel has a token, and it's checked to be long enough. */
export type AdminConfig =
  | (AdminSettings & { enabled: false })
  | (AdminSettings & {
      enabled: true;
      /** HERALD_ADMIN_TOKEN: the panel's login password. */
      token: string;
    });

/** The shortest HERALD_ADMIN_TOKEN accepted, so the panel's password can't be guessed. */
const MIN_ADMIN_TOKEN_LENGTH = 24;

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

/** Why HERALD_ADMIN_TOKEN can't guard an enabled admin panel, or null if it can. */
function adminTokenProblem(token: string | undefined): string | null {
  const hint = "make one with `openssl rand -hex 32` and set it in .env";
  if (!token) return `- HERALD_ADMIN_TOKEN: missing, but admin.enabled is on; ${hint}`;
  if (token.length < MIN_ADMIN_TOKEN_LENGTH) {
    return `- HERALD_ADMIN_TOKEN: too short (${token.length} characters, at least ${MIN_ADMIN_TOKEN_LENGTH} needed); ${hint}`;
  }
  return null;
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
  // Read from the raw file, so a missing token is listed even when other settings are wrong too.
  const adminEnabled = (raw as { admin?: { enabled?: unknown } }).admin?.enabled === true;
  const tokenProblem = adminEnabled ? adminTokenProblem(env.HERALD_ADMIN_TOKEN) : null;
  if (tokenProblem) problems.push(tokenProblem);
  if (!parsed.success || problems.length) throw new ConfigError(`Herald's configuration has problems:\n${problems.join("\n")}`);

  const s = parsed.data;
  const adminSettings = { host: s.admin.host, port: s.admin.port, inboxRetentionDays: s.admin.inbox_retention_days };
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
    // An enabled panel's token was checked above.
    admin: s.admin.enabled ? { ...adminSettings, enabled: true, token: env.HERALD_ADMIN_TOKEN! } : { ...adminSettings, enabled: false },
  };
}

/** Loads .env (secrets) and herald.toml (settings, or HERALD_CONFIG) from the project root. */
export function loadConfig(root = ROOT): Config {
  loadEnv(resolve(root, ".env"));
  const path = resolve(root, process.env.HERALD_CONFIG || "herald.toml");
  if (!existsSync(path)) throw new ConfigError(`No config at ${path}. Copy herald.example.toml to herald.toml and fill in monarch_id.`);
  return parseConfig(readFileSync(path, "utf8"), process.env, root);
}
