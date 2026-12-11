import type { LogLevel } from "./log.ts";
import type { EndStatus } from "./outcome.ts";

/**
 * What Herald made of a message addressed to it: nothing (not from the court, nor a task's command), a built-in, a
 * decree, or a task's command (task.command), which the task answered.
 */
export const HANDLED_AS = ["ignored", "builtin", "decree", "task"] as const;
export type HandledAs = (typeof HANDLED_AS)[number];

/** A task still running, or how it ended. */
export type TaskStatus = "active" | "done" | "cancelled" | "error";

/** What a Claude call was paid for: a decree's own turns, a ctx.ai call, or the admin panel's AI features. */
export type UsageSource = "decree" | "ai" | "admin";

/**
 * What Herald announces as it works, for watchers such as the admin panel. Payloads hold only plain
 * ids, strings and numbers so they can be streamed as JSON as they are.
 */
export interface HeraldEvents {
  /** A DM or @mention addressed to Herald, and what it was handled as; `id` is its inbound log row. */
  message: {
    id: number;
    at: number;
    userId: string;
    userName: string;
    guildId: string | null;
    channelId: string;
    isDm: boolean;
    text: string;
    handledAs: HandledAs;
    commandId: number | null;
    /** The task whose command it was. */
    taskId: string | null;
  };
  /** Herald sent someone a DM; `id` is its outbound log row. */
  dm: { id: number; at: number; userId: string; userName: string | null; channelId: string; text: string; files: number };
  /**
   * A decree began; `id` is its command row. `messageId` is the message that gave it, null for one a task issued, which
   * names its `taskId` instead (null for a decree someone gave).
   */
  "command.start": {
    id: number;
    channelId: string;
    text: string;
    userId: string;
    messageId: string | null;
    guildId: string | null;
    taskId: string | null;
  };
  /** A decree ended, with what it reported and how long it took. */
  "command.end": { id: number; status: EndStatus; outcome: string; ms: number };
  /** One Claude call was paid for: a decree turn, ctx.ai, or one of the admin panel's AI features. */
  usage: {
    source: UsageSource;
    commandId?: number | null;
    taskId?: string | null;
    /** Who asked, for the admin panel's AI features. */
    userId?: string | null;
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number;
  };
  /** One run of a task's listener or timer. */
  "task.run": { id: string; ms: number; ok: boolean; error: string | null };
  /** A task started, was updated, or ended (`error` says why it errored, if it did). */
  "task.status": { id: string; status: TaskStatus; error: string | null };
  /** A line Herald logged. */
  log: { level: LogLevel; scope: string | null; text: string; at: number };
}

export type EventType = keyof HeraldEvents;
export type Listener<K extends EventType> = (event: HeraldEvents[K]) => unknown;

/**
 * A typed publish/subscribe hub. Emitting is a loop over the type's listeners (nothing when none),
 * so emit points cost the bot next to nothing. Listeners run synchronously and must not throw into
 * the code that emitted: their errors (and rejected promises) are reported straight to the console,
 * not through util/log, whose own `log` events would otherwise loop back here.
 */
export class EventBus {
  private listeners = new Map<EventType, Set<Listener<any>>>();

  /**
   * Subscribes to one event type; returns the function that unsubscribes. A listener added during an
   * emit of its type is called in that same emit, since Set iteration visits new entries.
   */
  on<K extends EventType>(type: K, fn: Listener<K>): () => void {
    const set = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, set.add(fn));
    return () => void set.delete(fn);
  }

  /** Whether anyone listens for `type`, so emitters can skip building costly payloads. */
  listening(type: EventType): boolean {
    return !!this.listeners.get(type)?.size;
  }

  emit<K extends EventType>(type: K, event: HeraldEvents[K]): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of set) {
      try {
        const result = fn(event);
        if (result instanceof Promise) result.catch((err) => listenerFailed(type, err));
      } catch (err) {
        listenerFailed(type, err);
      }
    }
  }
}

function listenerFailed(type: EventType, err: unknown): void {
  console.error(`${new Date().toISOString()} ERROR [events] a "${type}" listener failed:`, err);
}

/** Herald's one event bus. */
export const bus = new EventBus();
