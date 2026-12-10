/**
 * Which code posted each message Herald posts, so a task that hears Herald's own posts (task.on("messageCreate", fn,
 * { herald: true })) never hears its own, and hears the others one hop along the poster's chain (chain.ts). A hook on
 * discord.js's REST layer notes the chain of the code making each request that creates a message, as it's made: a post
 * in a channel, a webhook post (a persona's, or an interaction's follow-up) and an interaction's reply. Once Discord
 * answers, the message's id is noted with it; a reply is known by its interaction's id from the start, as the message it
 * makes carries that id and the answer usually carries no message.
 *
 * Discord may tell the gateway about a message before the request that made it returns. A listener that needs to know
 * then waits for the requests in flight at that moment (MAX_WAIT_MS at most). A message whose origin is still unknown
 * isn't heard at all (it fails closed): a post Herald can't trace (a system message, a post from before a restart, a
 * webhook post made without waiting for its message) can't then be a way for a task to set itself off forever. The
 * wait goes on in the listener's own async context (a continuation runs in the context that awaited it), never the
 * poster's.
 */
import { type Chain, currentChain, firedByCode } from "../../court/index.ts";
import { logger } from "../../util/log.ts";
import { patchOnce, wrapMethod } from "../../util/patch.ts";
import { isDiscordId } from "../../util/snowflake.ts";
import { droppedLine } from "./bus.ts";
import { MAX_HOPS } from "./chain.ts";
import { fromOtherGuild, guildsInEvent, involvesBot } from "./events.ts";

const CHANNEL_POST = /^\/channels\/\d+\/messages$/;
/** A forum (or media) post: a thread whose starter message has the thread's id. */
const THREAD_POST = /^\/channels\/\d+\/threads$/;
const WEBHOOK_POST = /^\/webhooks\/\d+\/[^/]+$/;
const INTERACTION_REPLY = /^\/interactions\/(\d+)\/[^/]+\/callback$/;

/** How many posts' origins are kept, the latest. */
const KEPT = 5000;
/** The longest a listener waits for the requests in flight to answer. */
const MAX_WAIT_MS = 2000;
/** The longest a request counts as in flight (discord.js gives up on one after 15 s), so one that never settles isn't waited on forever. */
const IN_FLIGHT_MS = 15_000;

/** Enough of a request as discord.js queues it. */
interface QueuedRequest {
  method: string;
  fullRoute: string;
}

/** A message-creating request: one whose message is known by its id once Discord answers, or an interaction's reply. */
type Post = { kind: "message" } | { kind: "reply"; interactionId: string };

/** What a request posts, or null if it posts nothing. */
export function postOf({ method, fullRoute }: QueuedRequest): Post | null {
  if (method.toUpperCase() !== "POST") return null;
  if (CHANNEL_POST.test(fullRoute) || WEBHOOK_POST.test(fullRoute) || THREAD_POST.test(fullRoute)) return { kind: "message" };
  const interactionId = fullRoute.match(INTERACTION_REPLY)?.[1];
  return interactionId ? { kind: "reply", interactionId } : null;
}

/**
 * The message's id in Discord's answer to a post (a Response), read from a copy so discord.js still reads its own: the
 * message itself, or a forum post's starter (the thread's `message`, whose id is the thread's).
 */
async function postedId(answer: unknown): Promise<string | null> {
  const res = answer as { clone?: () => { json(): Promise<unknown> }; headers?: { get(name: string): string | null } };
  if (typeof res?.clone !== "function" || !res.headers?.get("content-type")?.startsWith("application/json")) return null;
  const body = (await res.clone().json()) as { id?: unknown; message?: { id?: unknown } } | null;
  const id = body?.message?.id ?? body?.id;
  return typeof id === "string" ? id : null;
}

export class PostOrigins {
  /** The chain that posted each message ("message:<id>") or interaction reply ("reply:<interaction id>"). */
  private readonly origins = new Map<string, Chain>();
  /** Message-creating requests not yet answered (and noted). */
  private readonly inFlight = new Set<Promise<void>>();
  /** Posts a dropped delivery has already been said for, so it's said once. */
  private readonly said = new Set<string>();

  constructor(
    private readonly maxWaitMs = MAX_WAIT_MS,
    private readonly inFlightMs = IN_FLIGHT_MS,
  ) {}

  /**
   * Notes `post`, being made by code running as `chain`, and its message once `sent` (the request) is answered. Returns
   * `sent` as it is: the caller waits for nothing more.
   */
  watch(post: Post, chain: Chain, sent: Promise<unknown>): Promise<unknown> {
    const by: Chain = Object.freeze({ task: chain.task, origin: chain.origin, depth: chain.depth, decreed: chain.decreed });
    // A reply is known from the start; an interaction is answered once, so a later reply (which Discord refuses) keeps
    // the first one's note, and a failed one takes away only its own.
    const reply = post.kind === "reply" ? `reply:${post.interactionId}` : null;
    if (reply && !this.origins.has(reply)) this.note(reply, by);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flight = sent
      .then(async (answer) => {
        if (post.kind !== "message") return;
        const id = await postedId(answer);
        if (id) this.note(`message:${id}`, by);
      })
      .catch(() => {
        if (reply && this.origins.get(reply) === by) this.origins.delete(reply); // nothing was posted
      })
      .finally(() => {
        clearTimeout(timer);
        this.inFlight.delete(flight);
      });
    this.inFlight.add(flight);
    timer = setTimeout(() => this.inFlight.delete(flight), this.inFlightMs); // one that never settles stops being waited on
    timer.unref?.();
    return sent;
  }

  /**
   * The chain that posted `message`: known at once, or once the requests in flight now have been answered (the promise);
   * null if nothing in flight could be it, or it's still unknown when they have (or the wait is up).
   */
  originOf(message: unknown): Chain | null | Promise<Chain | null> {
    const known = this.known(message);
    if (known) return known;
    if (!this.inFlight.size) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<void>((done) => {
      timer = setTimeout(done, this.maxWaitMs);
    });
    return Promise.race([Promise.allSettled([...this.inFlight]), cap]).then(() => {
      clearTimeout(timer);
      return this.known(message) ?? null;
    });
  }

  /** Whether a dropped delivery of `message` is yet to be said (true once per message). */
  firstDrop(message: unknown): boolean {
    const id = idOf(message) ?? "";
    if (this.said.has(id)) return false;
    this.said.add(id);
    if (this.said.size > KEPT) this.said.delete(this.said.values().next().value!);
    return true;
  }

  /** How many posts' origins are kept now. */
  get size(): number {
    return this.origins.size;
  }

  private known(message: unknown): Chain | undefined {
    const id = idOf(message);
    const byId = id ? this.origins.get(`message:${id}`) : undefined;
    if (byId) return byId;
    const m = message as { interactionMetadata?: { id?: unknown } | null; interaction?: { id?: unknown } | null } | null;
    const interactionId = m?.interactionMetadata?.id ?? m?.interaction?.id;
    return typeof interactionId === "string" ? this.origins.get(`reply:${interactionId}`) : undefined;
  }

  private note(key: string, chain: Chain): void {
    this.origins.delete(key);
    this.origins.set(key, chain);
    if (this.origins.size > KEPT) this.origins.delete(this.origins.keys().next().value!);
  }
}

const idOf = (message: unknown): string | undefined => {
  const id = (message as { id?: unknown } | null)?.id;
  return typeof id === "string" ? id : undefined;
};

/** A message's id for a log line: a Discord id, or "?" for anything else (a faked one's id is the faker's text). */
const messageId = (message: unknown): string => {
  const id = idOf(message);
  return isDiscordId(id) ? id : "?";
};

/** What hearing Herald's own posts needs from the task manager. */
export interface HeraldPostHooks {
  /** The bot's own user id. */
  botId: () => string | undefined;
  /** Whether a webhook is one of Herald's (its personas post through them). */
  ownsWebhook: (webhookId: string) => boolean;
  /** Says a dropped delivery: on task `taskId`'s console if it's running (null for no task's post), else in Herald's log. */
  warn: (taskId: string | null, line: string) => void;
}

/** The task a delivery is for: its id and server, and whether it has stopped by the time the delivery comes round. */
interface Hearer {
  readonly row: { readonly id: string; readonly guild_id: string | null };
  readonly stopped: boolean;
}

type Deliver = (chain: Chain) => void;

/**
 * How a listener that hears Herald's own posts ({ herald: true }) gets a messageCreate: another server's is skipped, a
 * member's goes as to any listener. Herald's own (its, or a persona's) is heard only as a post in a server (its DMs are
 * private; a system message has no poster), one hop along its poster's chain, never by the poster's task, and not at all
 * if the poster is unknown (fails closed). One fired by running code (firedByCode) goes on that code's chain, its origin
 * never looked up, so a fake can't pass for another task's post nor keep one from hearing.
 */
export function hearHeraldPost(posts: PostOrigins, hooks: HeraldPostHooks) {
  const hear = (task: Hearer, message: unknown, posted: Chain | null, deliver: Deliver): void => {
    if (task.stopped) return;
    if (!posted) {
      // At debug level, by ids alone: enough to look into a task that didn't answer.
      logger(`task ${task.row.id}`).debug(
        `Herald's post (message ${messageId(message)}) wasn't heard: Herald doesn't know which code posted it`,
      );
      return;
    }
    if (posted.task === task.row.id) return;
    const depth = posted.depth + 1;
    if (depth <= MAX_HOPS) {
      deliver({ task: null, origin: posted.task, depth, decreed: posted.decreed });
      return;
    }
    if (posts.firstDrop(message)) hooks.warn(posted.task, droppedLine(`A post (message ${messageId(message)}) to tasks hearing Herald's`));
  };
  return (task: Hearer, args: unknown[], deliver: Deliver): void => {
    if (fromOtherGuild(args, task.row.guild_id)) return;
    if (!involvesBot(args, hooks.botId(), hooks.ownsWebhook)) {
      deliver(currentChain());
      return;
    }
    const message = args[0];
    if (!guildsInEvent([message]).length || (message as { system?: unknown } | null)?.system === true) return;
    if (firedByCode()) {
      deliver(currentChain());
      return;
    }
    const origin = posts.originOf(message);
    // Waiting for the poster continues in the context the event came in (none, from the gateway), never the poster's.
    if (origin instanceof Promise) void origin.then((posted) => hear(task, message, posted, deliver));
    else hear(task, message, origin, deliver);
  };
}

/** Each REST manager's PostOrigins (one per Herald, so tests' Heralds don't share). */
const ORIGINS = new WeakMap<object, PostOrigins>();

/**
 * Patches discord.js's REST layer so every message-creating request is noted in `origins`, with the chain of the code
 * making it (read as it's made, in that code's own context). Install it before the REST guard, as the moderation log is:
 * a request the guard refuses posts nothing, so it's never noted, nor waited for.
 */
export function installPostOrigins(rest: object, origins: PostOrigins): void {
  ORIGINS.set(rest, origins);
  const proto = Object.getPrototypeOf(rest);
  patchOnce(proto, "__heraldPostOrigins", () =>
    wrapMethod(proto, "queueRequest", function (this: object, original: (request: QueuedRequest) => Promise<unknown>, request) {
      const noted = ORIGINS.get(this);
      const post = noted ? postOf(request) : null;
      if (!noted || !post) return original.call(this, request);
      return noted.watch(post, currentChain(), original.call(this, request));
    }),
  );
}
