import { z } from "zod";
import { LOG_LEVELS } from "../util/log.ts";
import { SNOWFLAKE } from "../util/snowflake.ts";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

/**
 * The model Herald's Claude calls use and how hard it thinks: herald.toml's `model` and `effort`, unless the
 * monarch switched them in the admin panel.
 */
export interface ModelChoice {
  model: string;
  effort: Effort;
}

const snowflake = z.string().regex(SNOWFLAKE, "must be a Discord id (Developer Mode → right-click → Copy ID)");

/** An https origin like https://herald.example.ts.net (a port is fine): no path, query or login. */
function isHttpsOrigin(text: string): boolean {
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.href === `${url.origin}/`;
  } catch {
    return false;
  }
}

const httpsOrigin = z.string().refine(isHttpsOrigin, "must be an https origin like https://herald.example.ts.net (no path)");

/** A Discord OAuth2 scope name, like `identify` or `guilds.members.read`. */
const oauthScope = z.string().regex(/^[a-z][a-z0-9_.]*$/, "must be a Discord OAuth2 scope like identify or guilds.members.read");

/** The settings in herald.toml. Secrets (the Discord token, the Anthropic key) stay in .env. */
export const settingsSchema = z
  .object({
    /** Your Discord user id: the monarch, the only one with full powers. */
    monarch_id: snowflake,
    model: z.string().min(1).default("claude-opus-5-5"),
    effort: z.enum(EFFORTS).default("medium"),
    /** Accepted only to let legacy configurations migrate. Never used for routing. */
    guild_id: z.union([snowflake, z.literal("")]).default(""),
    /** SQLite file; relative paths resolve from the project root. */
    data_root: z.string().min(1).default("data"),
    db: z.string().min(1).default("herald.db"),
    /** The monarch's own system prompt; relative paths resolve from the project root. */
    prompt: z.string().min(1).default("prompt.md"),
    /** Boot without restoring tasks. */
    safe_mode: z.boolean().default(false),
    log_level: z.enum(LOG_LEVELS).default("info"),
    channels: z
      .object({
        /** Channels blocked when the database is first created; unblocking them later sticks. */
        blocked_by_default: z.array(snowflake).default([]),
      })
      .strict()
      .prefault({}),
    admin: z
      .object({
        /** Serve the admin panel; it needs HERALD_ADMIN_TOKEN in .env. */
        enabled: z.boolean().default(false),
        /**
         * Where the panel listens. `0.0.0.0` listens on every interface (Tailscale, LAN, and the internet if the
         * machine is exposed); set it to the machine's Tailscale IP or `127.0.0.1` to narrow it.
         */
        host: z.string().min(1).default("0.0.0.0"),
        port: z.number().int().min(1).max(65535).default(8787),
        /** Days to keep messages addressed to Herald in the inbound log, whether or not the panel is on. */
        inbox_retention_days: z.number().int().positive().default(30),
        /**
         * The panel's public address: an https origin such as https://herald.example.ts.net, where `tailscale serve` puts it.
         * Discord sends people back to it after they sign in, so Herald never takes it from a request. Empty: not set.
         */
        public_url: z.union([httpsOrigin, z.literal("")]).default(""),
        /**
         * The courtier HERALD_ADMIN_COURTIER_TOKEN signs in as, to see the panel as the court does. Both set: on; neither: off.
         * They must be in the court when signing in. Empty: not set.
         */
        courtier_login: z.union([snowflake, z.literal("")]).default(""),
        /** Signing in with Discord, beside the token: on when client_id, public_url and DISCORD_CLIENT_SECRET (in .env) are all set. */
        discord: z
          .object({
            /** The Discord application's client id (developer portal → OAuth2). Empty: not set. */
            client_id: z.union([snowflake, z.literal("")]).default(""),
            /** What people are asked to allow. Only `identify` is used (it says who signed in), so it must be listed. */
            scopes: z
              .array(oauthScope)
              .refine((scopes) => scopes.includes("identify"), "must include identify: it's how Herald learns who signed in")
              .default(["identify"]),
          })
          .strict()
          .prefault({}),
      })
      .strict()
      .prefault({}),
  })
  .strict();

export type Settings = z.infer<typeof settingsSchema>;
