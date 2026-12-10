/**
 * Events tasks send each other (task.emit("pet.died", …), heard as "task:pet.died") and Herald sends them ("herald:…").
 * They go through this bus, which the TaskManager owns, never through the Discord client, so code can't fake one with
 * ctx.client.emit. An event reaches the tasks of the sender's server that listen for it right then, once, each with its
 * own copy of the payload, after the sending code carries on. It isn't stored, and a task never hears its own. A task
 * that has stopped sends nothing, and one stopped or swapped for new code (TaskManager.update) before a delivery to it
 * comes round misses that delivery, as it misses Discord's events during a swap. Each delivery runs outside its
 * sender's async context, so whoever acts for the listener is its own owner (TaskManager's runAs), never the sender.
 */
import type { Chain } from "../../court/index.ts";
import { errorMessage } from "../../util/errors.ts";
import { MAX_HOPS, nextHop } from "./chain.ts";
import { sharesServer } from "./events.ts";

/** The prefixes of the names that go on the bus: tasks' events, and Herald's. A new kind of sender is a prefix here. */
export const TASK_EVENT = "task:";
export const HERALD_EVENT = "herald:";
const PREFIXES = [TASK_EVENT, HERALD_EVENT];

/** What an event's name may be, after its prefix. */
const NAME = /^[A-Za-z0-9._-]{1,64}$/;
const NAME_RULE = '1 to 64 letters, digits, ".", "_" or "-"';
/** The most JSON an event's payload may take. */
const MAX_PAYLOAD_BYTES = 16 * 1024;

/** What a task's handler gets besides the payload: which event it is, who sent it, where and when. */
export interface TaskEvent {
  /** Its full name, prefix and all: "task:pet.died". */
  name: string;
  /** The task that sent it; null for Herald's own. */
  taskId: string | null;
  /** The courtier who owns that task; null for the monarch's, and for Herald's own. */
  ownerId: string | null;
  /** The server it was sent in. */
  guildId: string | null;
  /** When it was sent (ms). */
  at: number;
}

/** One task listening for one event. */
interface Hearer {
  taskId: string;
  guildId: string | null;
  /** Runs the task's handler with its own copy of the payload, as a run of `chain`. */
  hear(payload: unknown, event: TaskEvent, chain: Chain): void;
}

/** How sending went: heard by some task, heard by none, or dropped for going past MAX_HOPS. */
type Sent = "sent" | "unheard" | "dropped";

/** Whether task.on(name) listens on the bus rather than to the Discord client. */
export function onBus(name: string): boolean {
  return typeof name === "string" && PREFIXES.some((p) => name.startsWith(p));
}

/** The full name of an event sent as `name` (given without its prefix): throws if `name` breaks the rule. */
export function sentName(prefix: string, name: unknown): string {
  if (typeof name === "string" && NAME.test(name)) return prefix + name;
  throw new Error(`An event's name is ${NAME_RULE}, given without "${prefix}": got ${JSON.stringify(name)}.`);
}

/** A bus name task.on was given ("task:pet.died"), checked: throws if what follows its prefix breaks the rule. */
export function heardName(name: string): string {
  const prefix = PREFIXES.find((p) => name.startsWith(p));
  if (prefix && NAME.test(name.slice(prefix.length))) return name;
  throw new Error(`An event to listen for is "${TASK_EVENT}" or "${HERALD_EVENT}", then ${NAME_RULE}: got ${JSON.stringify(name)}.`);
}

/** A payload as the JSON each listener gets its own copy of: throws if it can't be JSON or takes more than MAX_PAYLOAD_BYTES. */
export function payloadJson(payload: unknown): string {
  let json: string | undefined;
  try {
    json = JSON.stringify(payload);
  } catch (err) {
    throw new Error(`An event's payload must be JSON: ${errorMessage(err)}`);
  }
  if (json === undefined) throw new Error("An event's payload must be JSON: objects, arrays, strings, numbers, booleans or null.");
  const bytes = Buffer.byteLength(json);
  if (bytes > MAX_PAYLOAD_BYTES)
    throw new Error(
      `An event's payload is at most ${MAX_PAYLOAD_BYTES / 1024} KB of JSON; this one is ${(bytes / 1024).toFixed(1)} KB. Send ids, and look the rest up.`,
    );
  return json;
}

/** Delivers task events: see the top of this file. */
export class TaskBus {
  private readonly hearers = new Map<string, Set<Hearer>>();

  /** `leave` runs a delivery outside its sender's async context: whoever is acting, and its log scope. */
  constructor(private readonly leave: (fn: () => void) => void) {}

  /** Lets `hearer` hear event `name` (its full name) until the returned function is called. */
  on(name: string, hearer: Hearer): () => void {
    const set = this.hearers.get(name) ?? new Set<Hearer>();
    this.hearers.set(name, set.add(hearer));
    return () => {
      set.delete(hearer);
      if (!set.size && this.hearers.get(name) === set) this.hearers.delete(name);
    };
  }

  /**
   * Sends `event` with payload `json` to the tasks listening for it now that share its server (see sharesServer), never
   * to `from`, the task whose doing it is (its sender's, by default). Each gets its own copy, once the running code
   * carries on, outside its context (`leave`), as a run one hop further along the running code's chain. If that hop is
   * past MAX_HOPS, no one gets it.
   */
  send(event: TaskEvent, json: string, from: string | null = event.taskId): Sent {
    const hearers = [...(this.hearers.get(event.name) ?? [])].filter((h) => h.taskId !== from && sharesServer(h.guildId, event.guildId));
    if (!hearers.length) return "unheard";
    const chain = nextHop(event.taskId);
    if (!chain) return "dropped";
    for (const h of hearers) setImmediate(() => this.leave(() => h.hear(JSON.parse(json), Object.freeze({ ...event }), chain)));
    return "sent";
  }
}

/** The line a dropped event leaves in the log of whoever sent it. */
export function droppedLine(name: string): string {
  return `${name} dropped: tasks had set each other off ${MAX_HOPS} times in a row, the most allowed.`;
}
