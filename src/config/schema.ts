import { z } from "zod";

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const snowflake = z.string().regex(/^\d{15,25}$/, "must be a Discord id (Developer Mode → right-click → Copy ID)");

/** The settings in herald.toml. Secrets (the Discord token, the Anthropic key) stay in .env. */
export const settingsSchema = z
  .object({
    /** Your Discord user id: the monarch, the only one with full powers. */
    monarch_id: snowflake,
    model: z.string().min(1).default("claude-opus-5-5"),
    effort: z.enum(EFFORTS).default("medium"),
    /** The server DM decrees act on; only needed when Herald is in more than one. */
    guild_id: z.union([snowflake, z.literal("")]).default(""),
    /** SQLite file; relative paths resolve from the project root. */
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
  })
  .strict();

export type Settings = z.infer<typeof settingsSchema>;
