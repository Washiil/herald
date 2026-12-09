/**
 * The panel's one connection to Herald's event stream: whether it's connected, the recent events and
 * log lines, and which cached queries each kind of event makes stale.
 */
import type { QueryClient } from "@tanstack/svelte-query";
import type { AdminEvent } from "$api";
import { api } from "./api.ts";
import { batch } from "./batch.ts";
import { firstPageOnly, onNews } from "./paging.ts";
import { keys, type Topic } from "./queries.ts";

type EventType = AdminEvent["type"];
export type LogEvent = Extract<AdminEvent, { type: "log" }>;

const MAX_ACTIVITY = 200;
const MAX_LOGS = 1000;
/** Events are gathered this long before the queries they touch refresh, once each. */
const BATCH_MS = 250;
/** Spend events come in bursts (one per Claude turn), so the queries they touch refresh at most this often. */
const SPEND_BATCH_MS = 2000;

/**
 * What each kind of event makes stale. `slow`: gathered over the longer window. `adds`: the paged list it
 * adds a row to (counted as new for a reader who paged through it). Log lines are appended, not refetched.
 */
const INVALIDATES: Record<EventType, { topics: Topic[]; slow?: true; adds?: Topic }> = {
	message: { topics: ["inbox", "users"], adds: "inbox" },
	dm: { topics: ["users"] },
	"command.start": { topics: ["decrees", "overview"], adds: "decrees" },
	"command.end": { topics: ["decrees", "overview", "users", "orders"] }, // a decree may have saved an order
	usage: { topics: ["usage", "users", "overview"], slow: true },
	"task.run": { topics: [] }, // can fire many times a second; task pages show runs from the feed
	"task.status": { topics: ["tasks", "overview", "users"] },
	log: { topics: [] },
};

class Live {
	connected = $state(false);
	/** Recent events other than log lines, oldest first. */
	activity = $state<AdminEvent[]>([]);
	/** Recent log lines, oldest first. */
	logs = $state<LogEvent[]>([]);
	/** New rows above paged lists the reader loaded more of, which weren't refetched under them. */
	waiting = $state<Partial<Record<Topic, number>>>({});

	private source: EventSource | undefined;
	private client: QueryClient | undefined;
	private lastSeq = 0;
	/** Rows added to each paged list since its queries were last refreshed. */
	private arrivals = new Map<Topic, number>();
	private readonly soon = batch<Topic>(BATCH_MS, (topics) => this.refresh(topics));
	private readonly later = batch<Topic>(SPEND_BATCH_MS, (topics) => this.refresh(topics));
	private readonly listeners = new Set<(event: AdminEvent) => void>();

	/** Calls `fn` with every new event (log lines included) until the function it returns is called. */
	listen(fn: (event: AdminEvent) => void): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	/** Opens the stream (once): Herald replays what it has buffered, then sends events as they happen. */
	connect(client: QueryClient): void {
		if (this.source) return;
		this.client = client;
		const source = new EventSource("/api/events");
		source.onopen = () => (this.connected = true);
		source.onerror = () => {
			this.connected = false;
			// EventSource reconnects by itself, resuming after the last id, unless the server refused it
			// (a 401 after Herald restarted): then it's closed for good, and the next connect() opens a new one.
			if (source.readyState !== EventSource.CLOSED || this.source !== source) return;
			this.source = undefined;
			// Probably a 401 after Herald restarted: asking for the session sends the browser to the login page
			// even on a page with nothing to refetch (the logs).
			void api.get("/api/session").catch(() => {});
		};
		source.onmessage = (message) => this.receive(JSON.parse(message.data) as AdminEvent);
		this.source = source;
	}

	/** Closes the stream and forgets what it brought (leaving the signed-in pages, or at logout). */
	close(): void {
		this.source?.close();
		this.source = undefined;
		this.connected = false;
		this.soon.cancel();
		this.later.cancel();
		this.activity = [];
		this.logs = [];
		this.waiting = {};
		this.arrivals.clear();
		this.lastSeq = 0;
	}

	/** Brings a paged list back to its newest page, with what arrived meanwhile. */
	showLatest(topic: Topic): void {
		this.waiting[topic] = 0;
		this.client?.setQueriesData({ queryKey: keys[topic] }, firstPageOnly);
		void this.client?.invalidateQueries({ queryKey: keys[topic] });
	}

	private receive(event: AdminEvent): void {
		if (event.seq <= this.lastSeq) return; // already seen (a replay after reconnecting)
		this.lastSeq = event.seq;
		if (event.type === "log") append(this.logs, event, MAX_LOGS);
		else append(this.activity, event, MAX_ACTIVITY);
		for (const fn of this.listeners) fn(event);
		const { topics, slow, adds } = INVALIDATES[event.type];
		if (adds) this.arrivals.set(adds, (this.arrivals.get(adds) ?? 0) + 1);
		(slow ? this.later : this.soon).add(topics);
	}

	/** Refetches what the topics cover, except paged lists the reader loaded more of: those wait, with a count of what's new. */
	private refresh(topics: Set<Topic>): void {
		const client = this.client;
		if (!client) return;
		for (const topic of topics) {
			const arrived = this.arrivals.get(topic) ?? 0;
			this.arrivals.delete(topic);
			let held = false;
			for (const query of client.getQueryCache().findAll({ queryKey: keys[topic] })) {
				const hold = onNews(query.state.data) === "hold";
				held ||= hold;
				void client.invalidateQueries({ queryKey: query.queryKey, exact: true, refetchType: hold ? "none" : "active" });
			}
			if (held && arrived) this.waiting[topic] = (this.waiting[topic] ?? 0) + arrived;
		}
	}
}

/** Adds `item` to a bounded list, dropping the oldest. */
function append<T>(list: T[], item: T, max: number): void {
	list.push(item);
	if (list.length > max) list.splice(0, list.length - max);
}

export const live = new Live();
