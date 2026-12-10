/**
 * Personas: characters Herald posts as (Viv the dog, a narrator, a game host), each under its own name and avatar. Posts
 * go through one webhook of Herald's per channel, whatever the face; Discord marks them as an app's, as it does every
 * webhook post. A thread posts through its channel's webhook. Where there's no webhook to post through (a DM, a channel
 * whose id isn't a bare one, a channel where Herald may not manage webhooks), a persona's post is an ordinary message
 * headed with its name.
 */
import {
  type APIWebhook,
  type Channel,
  ChannelType,
  type Client,
  type Message,
  type MessageCreateOptions,
  Routes,
  type TextBasedChannel,
  Webhook,
  type WebhookMessageCreateOptions,
} from "discord.js";

/** The name of the webhook Herald keeps in each channel for its personas (each post brings its own name). */
const HOOK_NAME = "Herald";
/** Discord's error codes for a webhook that's gone (deleted in the channel's settings, say), and for a missing permission. */
const UNKNOWN_WEBHOOK = 10015;
const MISSING_PERMISSIONS = 50013;
/** The channels Discord gives webhooks to, and the threads that post through their channel's. */
const HOOK_TYPES: ReadonlySet<ChannelType> = new Set([
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
  ChannelType.GuildForum,
  ChannelType.GuildMedia,
]);
const THREAD_TYPES: ReadonlySet<ChannelType> = new Set([
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
]);
/** A bare channel id: the only thing a webhook is ever looked up or made by. */
const BARE_ID = /^\d+$/;

/** discord.js builds a Webhook from the API's data itself; only its typings call that constructor private. */
const WebhookFromData = Webhook as unknown as new (client: Client, data: APIWebhook) => Webhook;

/** Who a persona's posts come from: a name and, if given, an avatar (an image URL). */
export interface PersonaFace {
  name: string;
  avatar?: string;
}

/** What a persona posts: text, or message options (embeds, files, components...) as a webhook takes them. */
export type PersonaContent = string | Omit<WebhookMessageCreateOptions, "username" | "avatarURL" | "threadId">;

/** A persona, ready to post: `send` posts in a channel (or thread) under its face and resolves to the message. */
export interface Persona {
  send(channel: TextBasedChannel, content: PersonaContent): Promise<Message>;
}

/**
 * Runs Herald's own part of a persona post, finding or making the channel's webhook, as Herald rather than whoever is
 * acting: a courtier's code may post as a persona but not manage webhooks. Given by the caller, as the court that knows
 * who is acting comes after this layer. What it runs touches only Herald's own client, never an object code handed in.
 */
export type Trusted = <T>(fn: () => Promise<T>) => Promise<T>;

/** Where a post in a channel goes: the channel whose webhook carries it, and the thread, if it's in one. */
interface HookRoute {
  holder: string;
  threadId?: string;
}

/** Text as message options. */
const asOptions = (content: PersonaContent) => (typeof content === "string" ? { content } : content);

/** Discord's error code on an error, if it has one. */
const codeOf = (err: unknown) => (err as { code?: unknown } | null)?.code;

/** A persona's post as an ordinary message where there's no webhook to post through: its name in bold, then the text. */
function postHeaded(channel: TextBasedChannel, name: string, content: PersonaContent): Promise<Message> {
  if (!channel.isSendable()) throw new Error(`Can't post in channel ${channel.id}.`);
  const options = asOptions(content);
  return channel.send({ ...options, content: `**${name}**: ${options.content ?? ""}`.trimEnd() } as MessageCreateOptions);
}

/**
 * Channel `channelId`'s webhook of Herald's for personas, as the API gives it: one Herald made earlier if there is one
 * (so restarts don't pile up webhooks), else a new one. Only Herald's own REST client and plain values are used.
 */
async function findOrMake(rest: Client["rest"], channelId: string, me: string | undefined): Promise<APIWebhook> {
  const hooks = (await rest.get(Routes.channelWebhooks(channelId))) as APIWebhook[];
  const mine = hooks.find((hook) => hook.user?.id === me && hook.name === HOOK_NAME && hook.token);
  if (mine) return mine;
  return (await rest.post(Routes.channelWebhooks(channelId), {
    body: { name: HOOK_NAME },
    reason: "Herald posts as its personas through it",
  })) as APIWebhook;
}

/**
 * Herald's personas and the webhooks they post through, kept in memory only (their tokens never reach anything code can
 * read). The guards ask it which webhooks are Herald's, and where each posts. Code hands in a channel and a face, which
 * may be anything: only their id and strings are taken, and the channel is looked up again in Herald's own client.
 */
export class Personas {
  /** Each channel's webhook, by channel id: a promise, so posts at the same moment share one lookup. */
  private readonly hooks = new Map<string, Promise<Webhook>>();
  /** The channel each of Herald's webhooks posts in, by webhook id, as Discord gave it. */
  private readonly channels = new Map<string, string>();
  /**
   * Herald's REST handle, taken once, as Herald starts: the webhook is found or made with it as Herald itself, outside
   * whoever is acting, so it must never be anything code could have put on the client since (ctx.client.rest = ...).
   */
  private readonly rest: Client["rest"];

  constructor(
    private readonly client: Client,
    private readonly trusted: Trusted = (fn) => fn(),
  ) {
    this.rest = client.rest;
  }

  /** Whether a webhook is one of Herald's. */
  owns(webhookId: string): boolean {
    return this.channels.has(webhookId);
  }

  /** The channel one of Herald's webhooks posts in. */
  channelOf(webhookId: string): string | undefined {
    return this.channels.get(webhookId);
  }

  /** A persona with this face, as ctx.persona gives it to code. */
  as(face: PersonaFace): Persona {
    return { send: (channel, content) => this.send(channel, face, content) };
  }

  /** Posts `content` in `channel` (or a thread of it) as `face`. */
  async send(channel: TextBasedChannel, face: PersonaFace, content: PersonaContent): Promise<Message> {
    const channelId = String(channel.id);
    const look = { username: String(face.name), avatarURL: face.avatar == null ? undefined : String(face.avatar) };
    const route = await this.routeOf(channelId);
    const posted = route && (await this.postThrough(route, { ...asOptions(content), ...look, threadId: route.threadId }));
    return posted ?? postHeaded(channel, look.username, content);
  }

  /** Herald's own channel with bare id `id`: from its cache, or from Discord. */
  private async channelById(id: string): Promise<Channel | null> {
    return this.client.channels.cache.get(id) ?? (await this.client.channels.fetch(id));
  }

  /**
   * Where a post in channel `id` goes, or null if neither it nor (for a thread) its channel can hold webhooks, or an id
   * isn't a bare one (a <#mention>, or anything else that isn't a plain id). The route holds only ids checked here as plain
   * strings: what the cache gives back is only asked its type, as anything in it may have been put there by code.
   */
  private async routeOf(id: string): Promise<HookRoute | null> {
    if (!BARE_ID.test(id)) return null;
    const channel = await this.channelById(id);
    if (!channel) return null;
    if (HOOK_TYPES.has(channel.type)) return { holder: id };
    if (!THREAD_TYPES.has(channel.type) || !("parentId" in channel)) return null;
    const parentId = String(channel.parentId);
    if (!BARE_ID.test(parentId)) return null;
    const parent = await this.channelById(parentId);
    return parent && HOOK_TYPES.has(parent.type) ? { holder: parentId, threadId: id } : null;
  }

  /**
   * Posts through the webhook carrying `route`, making it again once if it's found gone. Null if Herald may not manage
   * webhooks there, so the post goes out as an ordinary message instead.
   */
  private async postThrough(route: HookRoute, options: WebhookMessageCreateOptions): Promise<Message | null> {
    const pending = this.hookFor(route.holder);
    const hook = await allowedOrNull(pending);
    if (!hook) return null;
    try {
      return await hook.send(options);
    } catch (err) {
      if (codeOf(err) !== UNKNOWN_WEBHOOK) throw err;
      this.forget(route.holder, pending, hook.id);
      const remade = await allowedOrNull(this.hookFor(route.holder));
      return remade ? remade.send(options) : null;
    }
  }

  /** The webhook posting in channel `holder`, found or made as Herald itself (see Trusted). */
  private hookFor(holder: string): Promise<Webhook> {
    const known = this.hooks.get(holder);
    if (known) return known;
    const { rest } = this;
    const me = this.client.user?.id;
    const hook = this.trusted(() => findOrMake(rest, holder, me)).then((data) => {
      this.channels.set(data.id, data.channel_id ?? holder);
      return new WebhookFromData(this.client, data);
    });
    hook.catch(() => {
      if (this.hooks.get(holder) === hook) this.hooks.delete(holder);
    });
    this.hooks.set(holder, hook);
    return hook;
  }

  /** Drops webhook `hookId`, found gone, so the next post in `holder` finds or makes another (unless one already has). */
  private forget(holder: string, stale: Promise<Webhook>, hookId: string): void {
    if (this.hooks.get(holder) === stale) this.hooks.delete(holder);
    this.channels.delete(hookId);
  }
}

/** The webhook `pending` gives, or null if Herald may not manage webhooks in its channel. */
function allowedOrNull(pending: Promise<Webhook>): Promise<Webhook | null> {
  return pending.catch((err) => {
    if (codeOf(err) === MISSING_PERMISSIONS) return null;
    throw err;
  });
}
