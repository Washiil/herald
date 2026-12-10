import type { Client, Guild, Message } from "discord.js";
import type { AgentSetup } from "../agent/index.ts";
import { acting, channelLineage, fixedRequester, outsideActing, type Requester } from "../court/index.ts";
import type { Store, TaskRow } from "../db/index.ts";
import { type ChannelFinder, resolveChannel } from "../discord/channels.ts";
import { type MemberFinder, memberFinder } from "../discord/members.ts";
import { Personas } from "../discord/personas.ts";
import { buildCtx, type CtxInput, forTask, type HeraldCtx } from "../runtime/ctx.ts";
import { Statuses } from "../runtime/statuses.ts";
import { TaskManager } from "../runtime/tasks/index.ts";
import { PostOrigins } from "../runtime/tasks/posts.ts";
import { tellUser } from "./notify.ts";
import { TaskDecrees } from "./task-decrees.ts";

/** What a ctx needs beyond Herald's own state. */
export type CtxRequest = Omit<CtxInput, "client" | "claude" | "store" | "monarchId" | "tasks" | "personas" | "statuses">;

export interface HeraldOptions {
  client: Client;
  store: Store;
  monarchId: string;
  /** The server DM decrees act on, if configured (see homeGuild). */
  guildId?: string;
  /** How decrees are sent to Claude. */
  agent: AgentSetup;
}

/** Herald's shared state (client, store, tasks, monarch, Claude) and the lookups built on it. */
export class Herald {
  readonly client: Client;
  readonly store: Store;
  readonly monarchId: string;
  readonly agent: AgentSetup;
  readonly tasks: TaskManager<HeraldCtx>;
  /**
   * The characters Herald's code posts as. Finding or making a channel's webhook for them runs outside whoever is
   * acting, so a courtier's code can post as a persona without being allowed to manage webhooks.
   */
  readonly personas: Personas;
  /** The statuses code puts on members, and when each ends (started at boot once tasks are restored). */
  readonly statuses: Statuses;
  /**
   * Which code posted each message Herald posts, so tasks that hear Herald's posts never hear their own and stop at the
   * hop limit. Noted by a hook on the REST layer (installPostOrigins, at startup).
   */
  readonly posts = new PostOrigins();
  /** The decrees tasks issue (ctx.decree): who each runs as, and one at a time per task. */
  readonly taskDecrees = new TaskDecrees(this);
  private readonly guildId: string | undefined;

  constructor({ client, store, monarchId, guildId, agent }: HeraldOptions) {
    this.client = client;
    this.store = store;
    this.monarchId = monarchId;
    this.guildId = guildId;
    this.agent = agent;
    this.personas = new Personas(client, outsideActing);
    this.tasks = new TaskManager({
      client,
      store,
      botId: () => client.user?.id,
      ownsWebhook: (id) => this.personas.owns(id),
      posts: this.posts,
      taskCtx: async (row, from) =>
        forTask(from ?? (await this.restoreCtx(row)), row.id, { claude: agent.claude, store, decree: this.taskDecrees.issuerFor(row.id) }),
      runAs: (row, fn) => (row.owner_id ? acting.run(this.courtier(row.owner_id), fn) : fn()),
      outside: outsideActing,
      onFailure: (row, error) => {
        const text = `Task ${row.id} ("${row.description}") was switched off after repeated failures: ${error}`;
        void this.tellUser(this.monarchId, text);
        if (row.owner_id) void this.tellUser(row.owner_id, text);
      },
    });
    this.statuses = new Statuses({
      store,
      announce: (name, payload, guildId) => this.tasks.emitHerald(name, payload, guildId),
      outside: outsideActing,
    });
  }

  // --- who is asking (frozen: Herald decides by them, and code can reach them; see fixedRequester) ---
  monarch(name = "the monarch"): Requester {
    return fixedRequester({ id: this.monarchId, role: "monarch", name });
  }

  courtier(userId: string): Requester {
    return fixedRequester({ id: userId, role: "courtier", name: this.store.getCourtier(userId)?.name ?? userId });
  }

  /** The monarch, a courtier, or null for anyone else. */
  requesterFor(userId: string, fallbackName: string): Requester | null {
    if (userId === this.monarchId) return this.monarch(fallbackName);
    return this.store.isCourtier(userId) ? this.courtier(userId) : null;
  }

  /** Whether Herald must stay out of a channel: it, its parent channel (for a thread) or its category is blocked. */
  isBlockedChannel(channelId: string): boolean {
    const blocked = this.store.blockedChannelIds();
    if (!blocked.size) return false;
    const lineage = channelLineage(channelId, (id) => this.client.channels.cache.get(id) as { parentId?: string | null } | undefined);
    return lineage.some((id) => blocked.has(id));
  }

  // --- where to act ---
  /**
   * The server a DM decree acts on: guild_id from herald.toml if set, else the only server Herald
   * is in, else the server of the most recent decree.
   */
  homeGuild(): Guild | null {
    const guilds = this.client.guilds.cache;
    if (this.guildId) return guilds.get(this.guildId) ?? null;
    if (guilds.size <= 1) return guilds.first() ?? null;
    const latest = this.store.latestCommandGuildId();
    return (latest ? guilds.get(latest) : undefined) ?? guilds.first() ?? null;
  }

  /**
   * Gives decrees and tasks saved before servers were recorded the server they belong to: their
   * channel's when Herald can see it, else the home server. Run once Discord is ready, before
   * tasks are restored.
   */
  scopeOlderRows(): void {
    const home = this.homeGuild()?.id;
    for (const channelId of this.store.unscopedCommandChannels()) {
      const channel = this.client.channels.cache.get(channelId);
      const guildId = channel && "guildId" in channel && channel.guildId ? channel.guildId : home;
      if (guildId) this.store.scopeCommands(channelId, guildId);
    }
    if (home) this.store.scopeTasks(home);
  }

  /** The server a message acts on: its own, or the home guild for DMs. */
  guildFor(message: Message): Guild | null {
    return message.guild ?? this.homeGuild();
  }

  /** Member lookup in the server `message` acts on, resolved when it's first called. */
  memberFinderFor(message: Message): MemberFinder {
    return (query) => memberFinder(this.guildFor(message))(query);
  }

  /** Channel lookup in the server `message` acts on. */
  channelFinderFor(message: Message): ChannelFinder {
    return (query) => resolveChannel(this.guildFor(message), query);
  }

  // --- ctx for generated code ---
  buildCtx(input: CtxRequest): Promise<HeraldCtx> {
    return buildCtx({
      client: this.client,
      claude: this.agent.claude,
      store: this.store,
      monarchId: this.monarchId,
      tasks: this.tasks,
      personas: this.personas,
      statuses: this.statuses,
      ...input,
    });
  }

  /** The channel a task was created in, its creating decree's; null for one made in the panel, or by a decree with none. */
  taskChannelId(row: TaskRow): string | null {
    return (row.command_id ? this.store.getCommand(row.command_id)?.channel_id : null) || null;
  }

  /** Rebuilds a task's ctx at boot, pointing at the channel where it was created (and its own server, if it had none). */
  private async restoreCtx(row: TaskRow): Promise<HeraldCtx> {
    const channelId = this.taskChannelId(row);
    const fetched = channelId ? await this.client.channels.fetch(channelId).catch(() => null) : null;
    const channel = fetched?.isTextBased() ? fetched : null;
    const own = row.guild_id ? this.client.guilds.cache.get(row.guild_id) : undefined;
    const guild = (channel && !channel.isDMBased() ? channel.guild : null) ?? own ?? this.homeGuild();
    const requester = row.owner_id ? this.courtier(row.owner_id) : this.monarch();
    return this.buildCtx({ requester, guild, channel });
  }

  tellUser(userId: string, text: string): Promise<boolean> {
    return tellUser(this.client, userId, text);
  }
}
