import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { z } from "zod";
import { errorMessage } from "../util/errors.ts";
import type { LogLevel } from "../util/log.ts";
import { loadEnv } from "./env.ts";
import { type Effort, type Settings, settingsSchema } from "./schema.ts";

export { EFFORTS, type Effort, type ModelChoice } from "./schema.ts";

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

/** Where Discord sends people back after they sign in: the panel serves its callback at this path. */
export const DISCORD_CALLBACK_PATH = "/api/auth/discord/callback";

/** Signing in to the panel with Discord. */
export interface DiscordLogin {
  clientId: string;
  /** DISCORD_CLIENT_SECRET. */
  clientSecret: string;
  scopes: string[];
  /** Where Discord sends people back: public_url plus the callback path, never taken from a request. */
  redirectUri: string;
}

/** The admin panel's settings. Only an enabled panel has a token (checked to be long enough), and maybe Discord login. */
export type AdminConfig =
  | (AdminSettings & { enabled: false })
  | (AdminSettings & {
      enabled: true;
      /** HERALD_ADMIN_TOKEN: the panel's login password. */
      token: string;
      /** Set when client_id, DISCORD_CLIENT_SECRET and public_url all are; the token login works either way. */
      discord?: DiscordLogin;
      /** Set when admin.courtier_login and HERALD_ADMIN_COURTIER_TOKEN both are. */
      courtierLogin?: CourtierLogin;
    });

/** A second token, which signs in as one courtier: for seeing the panel as the court does. */
export interface CourtierLogin {
  /** HERALD_ADMIN_COURTIER_TOKEN. */
  token: string;
  /** admin.courtier_login: who it signs in as. */
  userId: string;
}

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

const TOKEN_HINT = "make one with `openssl rand -hex 32` and set it in .env";

/** Why a login token called `name` is too short to guard the panel, or null if it's long enough. */
function shortTokenProblem(name: string, token: string): string | null {
  if (token.length >= MIN_ADMIN_TOKEN_LENGTH) return null;
  return `- ${name}: too short (${token.length} characters, at least ${MIN_ADMIN_TOKEN_LENGTH} needed); ${TOKEN_HINT}`;
}

/** Why HERALD_ADMIN_TOKEN can't guard an enabled admin panel, or null if it can. */
function adminTokenProblem(token: string | undefined): string | null {
  if (!token) return `- HERALD_ADMIN_TOKEN: missing, but admin.enabled is on; ${TOKEN_HINT}`;
  return shortTokenProblem("HERALD_ADMIN_TOKEN", token);
}

/** The problems with the courtier login: half set up, a short token, or the monarch's token reused (it would sign in as the monarch). */
function courtierLoginProblems(admin: RawAdmin | undefined, env: Env): string[] {
  const userId = isSet(admin?.courtier_login);
  const token = env.HERALD_ADMIN_COURTIER_TOKEN;
  if (!userId && !token) return [];
  if (!token) return ["- HERALD_ADMIN_COURTIER_TOKEN: missing, but admin.courtier_login is set; they go together"];
  if (!userId) return ["- admin.courtier_login: missing, but HERALD_ADMIN_COURTIER_TOKEN is set; they go together"];
  if (token === env.HERALD_ADMIN_TOKEN) return ["- HERALD_ADMIN_COURTIER_TOKEN: the same as HERALD_ADMIN_TOKEN; it must differ"];
  const short = shortTokenProblem("HERALD_ADMIN_COURTIER_TOKEN", token);
  return short ? [short] : [];
}

/** The admin settings read before validation, so their problems are listed even when other settings are wrong too. */
type RawAdmin = { enabled?: unknown; public_url?: unknown; courtier_login?: unknown; discord?: { client_id?: unknown } };

const isSet = (value: unknown) => typeof value === "string" && value !== "";

/**
 * The problems when Discord login is only partly set up (it needs all of these together), one per missing
 * piece; none when it's all there or not started.
 */
function discordLoginProblems(admin: RawAdmin | undefined, env: Env): string[] {
  const given = Object.entries({
    "admin.discord.client_id": isSet(admin?.discord?.client_id),
    DISCORD_CLIENT_SECRET: !!env.DISCORD_CLIENT_SECRET,
    "admin.public_url": isSet(admin?.public_url),
  });
  const missing = given.filter(([, isGiven]) => !isGiven).map(([name]) => name);
  if (missing.length === 0 || missing.length === given.length) return [];
  const needs = given.map(([name]) => name).join(", ");
  return missing.map((name) => `- ${name}: missing, but Discord login needs ${needs} together`);
}

/** Discord login's settings, or nothing when it isn't set up (a half-set-up one was reported before this is reached). */
function discordLogin({ public_url, discord }: Settings["admin"], secret: string | undefined): { discord?: DiscordLogin } {
  if (!discord.client_id || !public_url || !secret) return {};
  const redirectUri = `${new URL(public_url).origin}${DISCORD_CALLBACK_PATH}`;
  return { discord: { clientId: discord.client_id, clientSecret: secret, scopes: discord.scopes, redirectUri } };
}

/** The courtier login, or nothing when it isn't set up (a half-set-up one was reported before this is reached). */
function courtierLogin(userId: string, token: string | undefined): { courtierLogin?: CourtierLogin } {
  return userId && token ? { courtierLogin: { token, userId } } : {};
}

/** Builds the config from herald.toml's text and the environment, listing every problem at once. */
export function parseConfig(toml: string, env: Env, root = ROOT): Config {
  let raw: unknown;
  try {
    raw = Bun.TOML.parse(toml);
  } catch (err) {
    throw new ConfigError(`herald.toml isn't valid TOML: ${errorMessage(err)}`);
  }
  const parsed = settingsSchema.safeParse(raw);
  const problems = parsed.success ? [] : parsed.error.issues.flatMap(describeIssue);
  if (!env.DISCORD_TOKEN) problems.push("- DISCORD_TOKEN: missing; set it in .env (see .env.example)");
  // Read from the raw file, so a missing token or half-set-up Discord login is listed even when other settings are wrong too.
  const rawAdmin = (raw as { admin?: RawAdmin }).admin;
  const adminEnabled = rawAdmin?.enabled === true;
  const tokenProblem = adminEnabled ? adminTokenProblem(env.HERALD_ADMIN_TOKEN) : null;
  if (tokenProblem) problems.push(tokenProblem);
  if (adminEnabled) problems.push(...discordLoginProblems(rawAdmin, env), ...courtierLoginProblems(rawAdmin, env));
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
    admin: s.admin.enabled
      ? {
          ...adminSettings,
          enabled: true,
          token: env.HERALD_ADMIN_TOKEN!,
          ...discordLogin(s.admin, env.DISCORD_CLIENT_SECRET),
          ...courtierLogin(s.admin.courtier_login, env.HERALD_ADMIN_COURTIER_TOKEN),
        }
      : { ...adminSettings, enabled: false },
  };
}

/** Loads .env (secrets) and herald.toml (settings, or HERALD_CONFIG) from the project root. */
export function loadConfig(root = ROOT): Config {
  loadEnv(resolve(root, ".env"));
  const path = resolve(root, process.env.HERALD_CONFIG || "herald.toml");
  if (!existsSync(path)) throw new ConfigError(`No config at ${path}. Copy herald.example.toml to herald.toml and fill in monarch_id.`);
  return parseConfig(readFileSync(path, "utf8"), process.env, root);
}
