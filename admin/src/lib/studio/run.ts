/**
 * What the Studio's Run pane shows of its task as it runs: its latest runs, its errors and its log lines, gathered from
 * the live event stream into small bounded lists, and the prompt "Send to chat" makes of an error. Pure, so `bun test`
 * can check it.
 */
import type { AdminEvent } from "$api";

export interface FeedRun {
	at: number;
	ms: number;
	ok: boolean;
	error: string | null;
}

/** Something that went wrong: a run that failed, or the task ending in error (its setup failing, say). */
export interface FeedError {
	at: number;
	text: string;
}

export interface FeedLog {
	at: number;
	level: string;
	text: string;
}

export interface Feed {
	runs: FeedRun[];
	errors: FeedError[];
	logs: FeedLog[];
}

/** How many of each the pane keeps, newest last. */
export const FEED_LIMITS = { runs: 20, errors: 10, logs: 40 } as const;

/** Adds `item` to a list, dropping the oldest past `max`. */
function keep<T>(list: T[], item: T, max: number): void {
	list.push(item);
	if (list.length > max) list.splice(0, list.length - max);
}

type Take<K extends AdminEvent["type"]> = (event: Extract<AdminEvent, { type: K }>, feed: Feed, taskId: string) => void;

/** What each kind of event adds to a task's feed, if it's about that task. Other kinds add nothing. */
const TAKES: { [K in AdminEvent["type"]]?: Take<K> } = {
	"task.run": ({ at, data }, feed, taskId) => {
		if (data.id !== taskId) return;
		keep(feed.runs, { at, ms: data.ms, ok: data.ok, error: data.error }, FEED_LIMITS.runs);
		if (!data.ok && data.error) keep(feed.errors, { at, text: data.error }, FEED_LIMITS.errors);
	},
	"task.status": ({ at, data }, feed, taskId) => {
		if (data.id === taskId && data.status === "error" && data.error) keep(feed.errors, { at, text: data.error }, FEED_LIMITS.errors);
	},
	// A task's log lines are scoped to it ("task t1abc"): its code's console output (a share of it each run, see
	// runtime/tasks/console.ts) and Herald's own notes about it (a failed setup, say).
	log: ({ data }, feed, taskId) => {
		if (data.scope === `task ${taskId}`) keep(feed.logs, { at: data.at, level: data.level, text: data.text }, FEED_LIMITS.logs);
	},
};

/** Adds what `event` says about task `taskId` to its feed. */
export function addToFeed(feed: Feed, event: AdminEvent, taskId: string): void {
	// biome-ignore lint/suspicious/noExplicitAny: each taker takes its own kind of event
	(TAKES[event.type] as Take<any> | undefined)?.(event, feed, taskId);
}

/** An empty feed, filled with what's already been seen (events in the order they came). */
export function feedFrom(events: AdminEvent[], taskId: string): Feed {
	const feed: Feed = { runs: [], errors: [], logs: [] };
	for (const event of events) addToFeed(feed, event, taskId);
	return feed;
}

/** How many log lines "Send to chat" takes, from how long before the error, and how long it may get. */
const PROMPT_LOG_LINES = 8;
const PROMPT_LOG_MS = 60_000;
const PROMPT_LINE_CHARS = 300;
const PROMPT_ERROR_CHARS = 1500;

const clip = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}…`);

/** The prompt "Send to chat" drops into the composer for an error: the error, and the task's log lines leading up to it. */
export function failurePrompt(error: FeedError, logs: FeedLog[]): string {
	// (The error's own log line says what the prompt already does.)
	const before = logs.filter((l) => l.at <= error.at + 1000 && l.at >= error.at - PROMPT_LOG_MS && !error.text.includes(l.text));
	const lines = before.slice(-PROMPT_LOG_LINES).map((l) => `${l.level}: ${clip(l.text, PROMPT_LINE_CHARS)}`);
	const log = lines.length ? `\n\nThe log just before:\n${lines.join("\n")}` : "";
	return `It failed with: ${clip(error.text, PROMPT_ERROR_CHARS)}${log}\n\nWhat's wrong, and how do we fix it?`;
}
