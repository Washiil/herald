import { bus, type EventType, type HeraldEvents } from "../util/events.ts";
import { RingBuffer } from "../util/ring-buffer.ts";
import type { AdminEvent } from "./api.ts";
import { apiHeaders } from "./headers.ts";

/** The bus events the panel shows. */
const STREAMED: EventType[] = ["message", "dm", "command.start", "command.end", "usage", "task.run", "task.status", "log"];
const EVENT_HISTORY = 500;
const LOG_HISTORY = 1000;
/**
 * A comment line this often keeps proxies and browsers from dropping a quiet stream, and is when a stream checks it may stay
 * open. Streamed answers (registry's ndjson) ping as often.
 */
export const HEARTBEAT_MS = 15_000;
/** A stream whose client has fallen this far behind (bytes queued) is closed rather than buffered without end. */
const MAX_QUEUED_BYTES = 1_000_000;
/** Opens every stream: sends the headers at once (Bun holds them until the first byte) and sets the browser's reconnect delay. */
const OPENING = "retry: 3000\n\n";

const encoder = new TextEncoder();

/** One server-sent event. JSON has no raw newlines, so the data fits on its one line. */
const frame = (e: AdminEvent) => `id: ${e.seq}\ndata: ${JSON.stringify(e)}\n\n`;

interface Client {
  send(e: AdminEvent): void;
  close(): void;
}

/** Collects bus events for the panel: the recent ones for replay, and live ones for every open stream. */
export interface EventHub {
  /**
   * GET /api/events: replays buffered events after the client's last seen one (Last-Event-ID or ?since=), then streams live
   * ones. At each heartbeat it asks `alive` (whether the session the stream was opened with still stands) and ends if not.
   */
  stream(req: Request, alive?: () => boolean): Response;
  /** The buffered log lines, oldest first. */
  recentLogs(): AdminEvent[];
  /** The buffered events other than log lines, oldest first. */
  recentEvents(): AdminEvent[];
  /** How many streams are open. */
  clients(): number;
  /** Unsubscribes from the bus and ends every stream. */
  stop(): void;
}

export function createEventHub(): EventHub {
  let seq = Date.now(); // so a client still holding an id from before a restart is behind every new one, and gets them all
  const events = new RingBuffer<AdminEvent>(EVENT_HISTORY);
  const logs = new RingBuffer<AdminEvent>(LOG_HISTORY);
  const clients = new Set<Client>();

  const offs = STREAMED.map((type) =>
    bus.on(type, (data: HeraldEvents[typeof type]) => {
      const e = { seq: ++seq, at: Date.now(), type, data } as AdminEvent;
      (type === "log" ? logs : events).push(e);
      for (const client of clients) client.send(e);
    }),
  );

  /** Buffered events and log lines after `since`, in order. */
  const replay = (since: number) => [...events.toArray(), ...logs.toArray()].filter((e) => e.seq > since).sort((a, b) => a.seq - b.seq);

  function stream(req: Request, alive: () => boolean = () => true): Response {
    const since = Number(req.headers.get("last-event-id") ?? new URL(req.url).searchParams.get("since")) || 0;
    let client: Client | undefined;
    const body = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          const opened = connect(controller, replay(since), alive, () => clients.delete(opened));
          client = opened;
          clients.add(opened);
          req.signal.addEventListener("abort", () => opened.close());
        },
        cancel: () => client?.close(),
      },
      new ByteLengthQueuingStrategy({ highWaterMark: 0 }), // so desiredSize counts the bytes queued
    );
    return new Response(body, { headers: { ...apiHeaders, "content-type": "text/event-stream", connection: "keep-alive" } });
  }

  return {
    stream,
    recentLogs: () => logs.toArray(),
    recentEvents: () => events.toArray(),
    clients: () => clients.size,
    stop() {
      for (const off of offs) off();
      for (const client of clients) client.close();
    },
  };
}

/**
 * A stream's sending end: opens with the replayed events, then frames live ones and sends a heartbeat, until it's
 * closed, the client goes away or `alive` says no at a heartbeat (then `onClose` runs, once). Only what's queued after
 * the replay counts towards MAX_QUEUED_BYTES, so a long replay doesn't close its own stream.
 */
function connect(
  controller: ReadableStreamDefaultController<Uint8Array>,
  replayed: AdminEvent[],
  alive: () => boolean,
  onClose: () => void,
): Client {
  let open = true;
  let floor = Number.NEGATIVE_INFINITY;
  const write = (text: string) => {
    if (!open) return;
    if ((controller.desiredSize ?? 0) < floor) return close();
    try {
      controller.enqueue(encoder.encode(text));
    } catch {
      close();
    }
  };
  const heartbeat = setInterval(() => (alive() ? write(": heartbeat\n\n") : close()), HEARTBEAT_MS);
  write(OPENING + replayed.map(frame).join(""));
  floor = (controller.desiredSize ?? 0) - MAX_QUEUED_BYTES;
  function close() {
    if (!open) return;
    open = false;
    clearInterval(heartbeat);
    onClose();
    try {
      controller.close();
    } catch {
      // the client already went away
    }
  }
  return { send: (e) => write(frame(e)), close };
}
