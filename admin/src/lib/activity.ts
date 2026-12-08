/** How the live feed reads each kind of event: a line of text and, where there's an id, a page to open. */
import type { AdminEvent } from "$api";
import { usd } from "./format.ts";

export interface FeedLine {
	text: string;
	href?: string;
	tone?: "ok" | "error";
}

type Describe<K extends AdminEvent["type"]> = (data: Extract<AdminEvent, { type: K }>["data"]) => FeedLine;

const DESCRIBE: { [K in AdminEvent["type"]]: Describe<K> } = {
	message: (m) => ({
		text: `${m.userName} ${m.isDm ? "DMed" : "mentioned"} Herald: “${m.text.slice(0, 80)}” (${m.handledAs})`,
		href: m.commandId ? `/decrees/${m.commandId}` : `/users/${m.userId}`,
	}),
	dm: (d) => ({
		text: `Herald DMed ${d.userName ?? d.userId}: “${d.text.slice(0, 80)}”${d.files ? ` (${d.files} ${d.files === 1 ? "file" : "files"})` : ""}`,
		href: `/users/${d.userId}`,
	}),
	"command.start": (c) => ({ text: `Decree #${c.id} started: “${c.text.slice(0, 80)}”`, href: `/decrees/${c.id}` }),
	"command.end": (c) => ({
		text: `Decree #${c.id} ${c.ok ? "succeeded" : "failed"} in ${(c.ms / 1000).toFixed(1)}s${c.ok ? "" : `: ${c.outcome.slice(0, 80)}`}`,
		href: `/decrees/${c.id}`,
		tone: c.ok ? "ok" : "error",
	}),
	usage: (u) => ({
		text: `${usd(u.costUsd)} on ${u.model} (${u.source})`,
		href: u.commandId ? `/decrees/${u.commandId}` : u.taskId ? `/tasks/${u.taskId}` : "/usage",
	}),
	"task.run": (r) => ({
		text: `Task ${r.id} ran in ${Math.round(r.ms)}ms${r.ok ? "" : `: ${r.error}`}`,
		href: `/tasks/${r.id}`,
		tone: r.ok ? undefined : "error",
	}),
	"task.status": (s) => ({
		text: `Task ${s.id} is ${s.status}${s.error ? `: ${s.error.slice(0, 80)}` : ""}`,
		href: `/tasks/${s.id}`,
		tone: s.status === "error" ? "error" : undefined,
	}),
	log: (l) => ({ text: `${l.level}: ${l.text.slice(0, 120)}`, href: "/logs", tone: l.level === "error" ? "error" : undefined }),
};

export function describe(event: AdminEvent): FeedLine {
	// TypeScript can't pair a union's tag with its data through an index, so the cast says what the table guarantees.
	return (DESCRIBE[event.type] as Describe<AdminEvent["type"]>)(event.data as never);
}
