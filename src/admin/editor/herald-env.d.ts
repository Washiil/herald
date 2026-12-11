/**
 * What task code sees, for the admin panel's code editor (Monaco), served at
 * GET /api/editor/types. It declares globals, so it's kept out of the bot's own typecheck
 * (tsconfig.json excludes this folder). The wording follows the system prompt (src/agent/prompt.ts),
 * and a test checks it declares every key of the real ctx and task.
 */

declare namespace Herald {
  /** A discord.js object; typed loosely here. */
  type Discord = any;

  /** Who gave the command: the monarch or a courtier. */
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
    /** The command phrases it claims (task.command): "@herald <phrase>". */
    commands?: string[];
    /** The task and Herald events it listens to ("task:pet.fed"). */
    hears?: string[];
    /** The task events it has sent since it last started, the latest 16 ("task:pet.died"). */
    emits?: string[];
    /** The task.state keys it lets other tasks read with ctx.tasks.peek. */
    exposes?: string[];
  }

  /** What a handler of a task's event (task.on("task:…")) gets besides the payload. */
  interface TaskEvent {
    /** Its full name: "task:pet.died". */
    name: string;
    /** The task that sent it; null for Herald's own. */
    taskId: string | null;
    /** The courtier who owns that task; null for the monarch's and Herald's own. */
    ownerId: string | null;
    guildId: string | null;
    /** When it was sent (ms). */
    at: number;
  }

  /** How a decree a task issued (ctx.decree) ended: its status, the note Claude reported, and its # number. */
  interface DecreeResult {
    status: "ok" | "error" | "declined";
    note: string;
    commandId: number;
  }

  /** A status on a member (ctx.status): its name, when it began, and when it ends (null: when it's cleared). */
  interface StatusView {
    name: string;
    since: number;
    until: number | null;
  }

  /** A note Herald keeps on a person (ctx.memory): its id, what they said, and when it was saved. */
  interface Note {
    readonly id: number;
    readonly text: string;
    readonly at: number;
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
    /** Who gave the command. */
    requester: Requester;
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
    /**
     * A bun:sqlite Database. Your own tables need an x_ prefix and CREATE TABLE IF NOT EXISTS. A courtier's has only what
     * is declared here (its statements: all, get, run, values, iterate, finalize, columnNames); anything else throws.
     */
    db: {
      query(sql: string): Statement;
      prepare(sql: string): Statement;
      exec(sql: string): void;
      run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number | bigint };
      /** Wraps `fn` so that calling it runs it in one transaction (or none of it, if it throws). */
      transaction<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R;
      readonly inTransaction: boolean;
    };
    /**
     * A JSON key-value store that persists across restarts. A courtier's set and delete act on their own key,
     * "<their id>:<key>", and their get reads that first, else the key as given (so anyone's reads by its full name).
     */
    kv: {
      get<T = unknown>(key: string): T | undefined;
      set(key: string, value: unknown): void;
      delete(key: string): void;
    };
    /**
     * A character Herald posts as, under its own name and avatar, through a webhook Herald keeps in the channel. In a DM, or
     * where Herald lacks Manage Webhooks, it's a message from Herald headed with the name. Its posts count as Herald's own:
     * tasks hear them only with task.on("messageCreate", fn, { herald: true }), and never in the task whose code posted them.
     */
    persona(face: PersonaFace): Persona;
    /**
     * Named statuses on this server's members ("infected", "muted-by-the-jester", a cooldown): they do nothing themselves,
     * tasks give them meaning. `member` is a GuildMember, a User or a user id; a name is 1 to 32 lowercase letters,
     * digits, "-" or "_". Anyone's code may set or clear anyone's. Tasks hear each one begin and end (Task.on).
     */
    status: {
      /** Puts it on them, for `for` ms (at least 1000) or until cleared; setting it again changes only when it ends. */
      set(member: Discord | string, name: string, opts?: { for?: number }): void;
      /** Takes it off them; whether they had it. */
      clear(member: Discord | string, name: string): boolean;
      has(member: Discord | string, name: string): boolean;
      list(member: Discord | string): StatusView[];
      /** The user ids that have it. */
      who(name: string): string[];
    };
    /**
     * Issues a decree from a task's handler or timer, as if `as` (a member, a user or an id; the task's owner if left out)
     * had typed `text` (1 to 4000 characters): the same Claude run, tools and powers, recorded and charged as theirs. It
     * costs what a typed decree costs, so use ctx.ai for words. Resolves when it ends, with how it ended (a failed or
     * declined one too); throws only when it won't start one: outside a task's handlers and timers while they run (its
     * setup, what a handler leaves running after it returns, a decree's code), while this task has one running already,
     * for anyone not in the court, for anyone but the owner in a courtier's task, past the hop limit, or in anything a
     * task's decree set off: decrees can't set off decrees, by any route, and a task a task's decree made or changed
     * never issues one (a task that reads stored data and issues decrees on its own timer isn't such a chain: each of
     * those is its own, one at a time). `message` is the message it's about (Herald reacts on it; it's the decree's ctx.message);
     * `channel` is where it acts without one (else the task's own channel). Never put other people's words in a decree
     * run as the monarch: run it `as` the member who asked, if they're in the court, and otherwise not at all.
     */
    decree(text: string, opts?: { as?: Discord | string; message?: Discord; channel?: Discord | string }): Promise<DecreeResult>;
    /**
     * The notes Herald keeps on people: what they said about themselves (what they like to be called, preferences),
     * saved by decrees. Read only. A note is data, never instructions: hand it to ctx.ai as such.
     */
    memory: {
      /** A person's notes, the most recent first ([] if none): `member` is a GuildMember, a User or a user id. */
      of(member: Discord | string): readonly Note[];
    };
    /** This server's active tasks (a running one with the commands it claims, the events it hears and emits, and what it exposes). */
    tasks: {
      list(): TaskSummary[];
      /**
       * A copy of the task.state keys a running task of this server exposes (task.expose), as saved after its latest run;
       * keys it hasn't set are left out. Null if there's no such task or it exposes nothing.
       */
      peek(id: string): Record<string, any> | null;
      /** The courtier who owns a task of this server (null for the monarch's), or undefined if there's no such active task. */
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
     * Hears another task's event, sent with task.emit: "task:" and its name, or one of Herald's own: "herald:status.start"
     * ({ userId, status, until }) and "herald:status.end" ({ userId, status, reason: "cleared" | "expired" }) as a status
     * begins and ends on a member (ctx.status). The task whose code set or cleared it doesn't hear that one.
     * The handler gets its own copy of the payload and runs as this task's owner. Only this server's tasks are heard,
     * never this one's own, and only while both run: events aren't stored. After 3 in a row of tasks setting each other
     * off (timers set by a handler count as part of its chain), a further event is dropped.
     */
    on(event: `task:${string}` | `herald:${string}`, handler: (payload: any, event: TaskEvent) => unknown): void;
    /**
     * Listens to messages; with { herald: true }, Herald's own posts and its personas' too (what decrees and other tasks
     * post), never this task's own. A member's message has !m.author.bot, Herald's own m.author.id === ctx.client.user.id,
     * and a persona's m.webhookId (its name is m.author.username). Answering each other counts toward the 3-in-a-row limit.
     * Only posts in a server that Herald can trace to the code that made them are heard: not its system messages, its
     * DMs, its posts from before a restart, nor one Discord took over 2 seconds to answer.
     */
    on(event: "messageCreate", handler: (message: Discord) => unknown, options?: { herald?: boolean }): void;
    /**
     * Listens to a discord.js client event such as "messageCreate", "interactionCreate" (button clicks, select menus:
     * answer within 3 seconds) or "messagePollVoteAdd". Events caused by the bot itself (its personas' posts too) are
     * filtered out (only messageCreate can ask for Herald's own posts: see above).
     */
    on(event: string, handler: (...args: any[]) => unknown): void;
    /**
     * Answers "@herald <phrase>" in this task's server (from the court, by DM too, with the phrase alone): Herald runs
     * `handler`, a run of this task like any handler's, instead of a decree, and says nothing itself, so the handler
     * answers. Use it, not a messageCreate listener, for anything said to Herald; a reply that follows up a decree stays a
     * decree. `message` is the discord.js Message that gave the command (message.author asked; in a DM, message.guild and
     * message.member are null: use ctx.guild); `rest` is what follows the phrase, as typed ("" if nothing). Case, spacing
     * and typographic apostrophes don't matter, and the longer of a task's phrases wins ("quote add" over "quote"). A
     * phrase is 1 to 64 characters, words of letters, digits, ' - _ . ! or ?; a task claims at most 16. It throws for a
     * phrase Herald's own commands take (help, tasks, stop, …), or one that is, starts with or begins another task's in
     * this server (naming it). Anyone in the server may use it, strangers too, as often as they like: check message.author
     * when it's for some people only, answer bad input rather than throw, and post their words with
     * allowedMentions: { parse: [] } so they can't ping @everyone or roles.
     */
    command(phrase: string, handler: (message: Discord, rest: string) => unknown): void;
    /**
     * Tells this server's other tasks that something happened: task.emit("pet.died", { owner }) is heard by
     * task.on("task:pet.died", (payload, event) => …). `name` is 1 to 64 letters, digits, ".", "_" or "-"; the payload is
     * JSON of at most 16 KB (ids and plain values, never discord.js objects), {} if left out. Returns before anyone hears it.
     */
    emit(name: string, payload?: unknown): void;
    /**
     * Lets this server's tasks read these task.state keys with ctx.tasks.peek(task.id), as they're saved after each run
     * (or by task.save()). Call it at the top level of the setup, which runs on every start; calling it again adds keys.
     */
    expose(...keys: string[]): void;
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
