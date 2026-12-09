/** Every page of the panel, for the sidebar, the page headers and the ⌘K palette. */
import type { Component } from "svelte";
import type { OverviewResponse } from "$api";
import type { Tone } from "./tones.ts";
import Activity from "@lucide/svelte/icons/activity";
import CircleDollarSign from "@lucide/svelte/icons/circle-dollar-sign";
import Gavel from "@lucide/svelte/icons/gavel";
import Inbox from "@lucide/svelte/icons/inbox";
import LayoutDashboard from "@lucide/svelte/icons/layout-dashboard";
import ListChecks from "@lucide/svelte/icons/list-checks";
import ScrollText from "@lucide/svelte/icons/scroll-text";
import Settings from "@lucide/svelte/icons/settings";
import Sparkles from "@lucide/svelte/icons/sparkles";
import Users from "@lucide/svelte/icons/users";

/** The sidebar's sections, in order. */
export const GROUPS = ["Monitor", "People", "Automation", "Tools"] as const;
export type Group = (typeof GROUPS)[number];

export interface Page {
	href: string;
	title: string;
	/** One line under the page's title saying what it's for. */
	description: string;
	icon: Component;
	group: Group;
	/** Only the monarch may use it, as it makes requests Herald refuses a courtier: their panel leaves it out, and says so if they open it. */
	monarchOnly?: true;
	/** A count beside it in the sidebar, from the overview, when there's something to look at (e.g. tasks failing). */
	badge?: (overview: OverviewResponse) => { count: number; tone: Tone; title: string } | null;
}

export const PAGES: Page[] = [
	{ href: "/", title: "Overview", description: "How Herald is doing right now.", icon: LayoutDashboard, group: "Monitor" },
	{ href: "/usage", title: "Usage", description: "What Claude cost, by day, model and person.", icon: CircleDollarSign, group: "Monitor" },
	{ href: "/logs", title: "Logs", description: "Herald's log, live.", icon: Activity, group: "Monitor" },
	{ href: "/users", title: "Users", description: "Everyone who has written to Herald, and the court.", icon: Users, group: "People" },
	{ href: "/inbox", title: "Inbox", description: "Every DM and mention Herald got, and what it made of each.", icon: Inbox, group: "People" },
	{
		href: "/decrees",
		title: "Decrees",
		description: "Every command Herald carried out, newest first.",
		icon: Gavel,
		group: "Automation",
		badge: (o) => (o.decrees.lastDay.failed ? { count: o.decrees.lastDay.failed, tone: "danger", title: "failed in the last 24 hours" } : null),
	},
	{
		href: "/tasks",
		title: "Tasks",
		description: "Decrees that keep running: listeners and timers.",
		icon: ListChecks,
		group: "Automation",
		badge: (o) => {
			if (o.failingTasks.length) return { count: o.failingTasks.length, tone: "danger", title: "failing" };
			if (o.dormantTasks) return { count: o.dormantTasks, tone: "warning", title: "dormant (active but not running)" };
			return o.activeTasks ? { count: o.activeTasks, tone: "neutral", title: "running" } : null;
		},
	},
	{ href: "/orders", title: "Orders", description: "Saved commands anyone in the court can cast by name.", icon: ScrollText, group: "Automation" },
	{ href: "/ask", title: "Ask", description: "Questions about Herald's data, answered by Claude.", icon: Sparkles, group: "Tools", monarchOnly: true },
	{ href: "/settings", title: "Settings", description: "Herald's model, the court and blocked channels.", icon: Settings, group: "Tools" },
];

/** The pages someone may use: every one for the monarch, those that change nothing for a courtier. */
export const pagesFor = (monarch: boolean): Page[] => PAGES.filter((p) => monarch || !p.monarchOnly);

/** The pages someone may use, by sidebar section (sections left empty are left out). */
export function groupsFor(monarch: boolean): { group: Group; pages: Page[] }[] {
	const pages = pagesFor(monarch);
	return GROUPS.map((group) => ({ group, pages: pages.filter((p) => p.group === group) })).filter((g) => g.pages.length);
}

/** The page `pathname` is on (its own or a parent's, like /tasks for /tasks/t1abc). */
export function pageOf(pathname: string): Page | undefined {
	return PAGES.find((p) => (p.href === "/" ? pathname === "/" : pathname === p.href || pathname.startsWith(`${p.href}/`)));
}
