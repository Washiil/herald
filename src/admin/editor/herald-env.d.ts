/**
 * What task and order code sees, for the admin panel's code editor (Monaco), served at
 * GET /api/editor/types. It declares globals, so it's kept out of the bot's own typecheck
 * (tsconfig.json excludes this folder). The wording follows the system prompt (src/agent/prompt.ts),
 * and a test checks it declares every key of the real ctx and task.
 */

declare namespace Herald {
  /** A discord.js object; typed loosely here. */
  type Discord = any;

  /** Who gave the command: the monarch or a courtier. When the monarch casts an order a courtier saved, role is "courtier". */
  interface Requester {
    id: string;
    role: "monarch" | "courtier";
    name: string;
  }

  interface AskOptions {
    system?: string;
    maxTokens?: number;
    effort?: "low" | "medium" | "high";
  }

  /** A task as ctx.tasks lists it. */
  interface TaskSummary {
    id: string;
    description: string;
    /** The courtier who owns it; null for the monarch's. */
    ownerId: string | null;
    guildId: string | null;
    /** How many of its runs in a row have failed (it's switched off after 5). */
    failures?: number;
  }

  /** Who a persona's posts come from: a name and, if given, an avatar (an image URL). */
  interface PersonaFace {
    name: string;
    avatar?: string;
  }

  /** A character Herald posts as. */
  interface Persona {
    /** Posts in a channel or thread under the persona's name and avatar: text, or message options (embeds, files, ...). */
    send(channel: Discord, content: string | Record<string, unknown>): Promise<Discord>;
  }

  /** A bun:sqlite statement. */
  interface Statement {
    all(...params: unknown[]): any[];
    get(...params: unknown[]): any;
    run(...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
  }

  /** Everything generated code can reach. */
  interface Ctx {
    /** The discord.js Client. */
    client: Discord;
    /** The server the command acts on (for a DM, the server Herald acts on). In task code, the server where the task was created. */
    guild: Discord | null;
    /** Where the command was given. In task code, the channel where the task was created. */
    channel: Discord | null;
    /** The command message. In task code, the creating command while the task is first set up, and null after a restart. */
    message: Discord | null;
    /** The monarch's GuildMember. */
    monarch: Discord | null;
    /** Who gave the command (when the monarch casts an order a courtier saved, role is "courtier"). */
    requester: Requester;
    /** When an order is cast: the text after its name ("summary 6 hours" → "6 hours"); otherwise "". */
    args: string;
    /** The discord.js module, e.g. discord.PermissionFlagsBits, discord.EmbedBuilder. */
    discord: Discord;
    /** Fuzzy lookup by id, mention, username, display name or nickname; up to 5 GuildMembers, best first. */
    findMember(query: string): Promise<Discord[]>;
    /** Every member of the server, as a Collection, without hitting Discord's rate limit on repeated full fetches. */
    allMembers(): Promise<Discord>;
    /** One Claude call with no tools; returns text. Use it to write heckles, summaries, poems, verdicts. */
    ai(prompt: string, opts?: AskOptions): Promise<string>;
    /** Message history, oldest first. `since` is a Date or ms timestamp. */
    fetchMessages(channel: Discord, opts?: { since?: Date | number; limit?: number }): Promise<Discord[]>;
    sleep(ms: number): Promise<void>;
    /** A bun:sqlite Database. Your own tables need an x_ prefix and CREATE TABLE IF NOT EXISTS. */
    db: {
      query(sql: string): Statement;
      prepare(sql: string): Statement;
      exec(sql: string): void;
      run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
    };
    /** A JSON key-value store that persists across restarts. */
    kv: {
      get<T = unknown>(key: string): T | undefined;
      set(key: string, value: unknown): void;
      delete(key: string): void;
    };
    /**
     * A character Herald posts as, under its own name and avatar, through a webhook Herald keeps in the channel. In a DM, or
     * where Herald lacks Manage Webhooks, it's a message from Herald headed with the name. Its posts count as Herald's own,
     * so tasks don't see them.
     */
    persona(face: PersonaFace): Persona;
    /** This server's active tasks. */
    tasks: {
      list(): TaskSummary[];
      /** The courtier who owns a task (null for the monarch's), or undefined if there's no such active task. */
      ownerOf(id: string): string | null | undefined;
      cancel(id: string): boolean;
    };
  }

  /** The `task` object a task's setup code gets. The setup runs on creation and on every restart, so it only registers behaviour. */
  interface Task {
    readonly id: string;
    readonly description: string;
    /** A JSON object kept in the database. Keep counters and progress here, never in local variables. Saved after each handler runs. */
    state: Record<string, any>;
    /**
     * Listens to a discord.js client event such as "messageCreate", "interactionCreate" (button clicks, select menus:
     * answer within 3 seconds) or "messagePollVoteAdd". Events caused by the bot itself (its personas' posts too) are
     * filtered out.
     */
    on(event: string, handler: (...args: any[]) => unknown): void;
    /** Repeats `fn` every `ms` (minimum 1000ms). */
    every(ms: number, fn: () => unknown): void;
    /** Runs `fn` once at a time; if the bot was down then, as soon as it's back. Keep the time in task.state. */
    at(when: Date | number, fn: () => unknown): void;
    /** Saves task.state mid-handler. */
    save(): void;
    /** Finishes the task and removes its listeners and timers. */
    done(): void;
  }
}

/** Everything the code can reach: the client, where it was given, helpers, the database. */
declare const ctx: Herald.Ctx;
/** The task being set up (only in task code). */
declare const task: Herald.Task;
/** The discord.js module. */
declare const discord: Herald.Discord;
