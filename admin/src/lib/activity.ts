/**
 * How the live feed reads each kind of event: a line of text and, where there's an id, a page to open. Statuses are
 * worded as their badges are (BADGES), so the feed and the pages agree.
 */
import type { AdminEvent } from "$api";
import { BADGES } from "./badges.ts";
import { modelName, usd } from "./format.ts";
import { isSource, SOURCES } from "./sources.ts";
import type { Tone } from "./tones.ts";

export interface FeedLine {
	text: string;
	href?: string;
	/** Its text's colour, if it has one: how it went, or the colour of the task state it names. */
	tone?: Tone;
	/** A dot's colour beside the line (spend, in its source's chart colour). */
	dot?: string;
}

/** A user's name as the panel calls them, if it knows them. */
export type NameOf = (userId: string) => string | null | undefined;

type Describe<K extends AdminEvent["type"]> = (data: Extract<AdminEvent, { type: K }>["data"], nameOf: NameOf) => FeedLine;

const DESCRIBE: { [K in AdminEvent["type"]]: Describe<K> } = {
	message: (m, nameOf) => ({
		text: `${nameOf(m.userId) ?? m.userName} ${m.isDm ? "DMed" : "mentioned"} Herald: “${m.text.slice(0, 80)}” (${BADGES.handled[m.handledAs].label.toLowerCase()}${m.taskId ? ` ${m.taskId}` : ""})`,
		href: m.commandId ? `/decrees/${m.commandId}` : m.taskId ? `/tasks/${m.taskId}` : `/users/${m.userId}`,
	}),
	dm: (d, nameOf) => ({
		text: `Herald DMed ${nameOf(d.userId) ?? d.userName ?? d.userId}: “${d.text.slice(0, 80)}”${d.files ? ` (${d.files} ${d.files === 1 ? "file" : "files"})` : ""}`,
		href: `/users/${d.userId}`,
	}),
	"command.start": (c) => ({
		text: `Decree #${c.id} started${c.taskId ? ` (issued by task ${c.taskId})` : ""}: “${c.text.slice(0, 80)}”`,
		href: `/decrees/${c.id}`,
	}),
	"command.end": (c) => ({
		text: `Decree #${c.id} ${BADGES.decree[c.status].label.toLowerCase()} in ${(c.ms / 1000).toFixed(1)}s${c.status === "ok" ? "" : `: ${c.outcome.slice(0, 80)}`}`,
		href: `/decrees/${c.id}`,
		tone: BADGES.decree[c.status].tone,
	}),
	usage: (u) => ({
		text: `${isSource(u.source) ? SOURCES[u.source].noun : u.source} spent ${usd(u.costUsd)} on ${modelName(u.model)}`,
		href: u.commandId ? `/decrees/${u.commandId}` : u.taskId ? `/tasks/${u.taskId}` : "/usage",
		dot: isSource(u.source) ? SOURCES[u.source].color : undefined,
	}),
	"task.run": (r) => ({
		text: `Task ${r.id} ran in ${Math.round(r.ms)}ms${r.ok ? "" : `: ${r.error}`}`,
		href: `/tasks/${r.id}`,
		tone: r.ok ? undefined : "danger",
	}),
	"task.status": (s) => ({
		text: `Task ${s.id}: ${BADGES.task[s.status].label}${s.error ? ` (${s.error.slice(0, 80)})` : ""}`,
		href: `/tasks/${s.id}`,
		tone: BADGES.task[s.status].tone,
	}),
	log: (l) => ({ text: `${l.level}: ${l.text.slice(0, 120)}`, href: "/logs", tone: l.level === "error" ? "danger" : undefined }),
};

/** How the feed reads `event`, naming people with `nameOf` (the panel's own names for them) where it can. */
export function describe(event: AdminEvent, nameOf: NameOf = () => null): FeedLine {
	// TypeScript can't pair a union's tag with its data through an index, so the cast says what the table guarantees.
	return (DESCRIBE[event.type] as Describe<AdminEvent["type"]>)(event.data as never, nameOf);
}
