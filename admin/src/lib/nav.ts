/** Every page of the panel, for the sidebar, the page headers and the ⌘K palette. */
import type { Component } from "svelte";
import type { OverviewResponse } from "$api";
import { liveCounts } from "./tasks.ts";
import type { Tone } from "./tones.ts";
import Activity from "@lucide/svelte/icons/activity";
import CircleDollarSign from "@lucide/svelte/icons/circle-dollar-sign";
import CodeXml from "@lucide/svelte/icons/code-xml";
import Gavel from "@lucide/svelte/icons/gavel";
import Inbox from "@lucide/svelte/icons/inbox";
import LayoutDashboard from "@lucide/svelte/icons/layout-dashboard";
import ListChecks from "@lucide/svelte/icons/list-checks";
import MessageCircleQuestionMark from "@lucide/svelte/icons/message-circle-question-mark";
import ScrollText from "@lucide/svelte/icons/scroll-text";
import Settings from "@lucide/svelte/icons/settings";
import Users from "@lucide/svelte/icons/users";

/** The sidebar's sections, in order. */
export const GROUPS = ["Monitor", "People", "Automation", "Tools"] as const;
export type Group = (typeof GROUPS)[number];

/** How a page sits under the top bar, as the classes of the box it's rendered in. */
export const LAYOUTS = {
	/** A padded column, at most 1200px wide, that scrolls with the window. */
	page: "mx-auto w-full max-w-[1200px] flex-1 px-4 py-5 md:px-8 md:py-7",
	/** Exactly the screen under the top bar, edge to edge: for pages with panes or a composer of their own, which scroll inside. */
	workspace: "flex h-[calc(100svh-3rem)] min-h-0 w-full flex-col",
} as const;
export type Layout = keyof typeof LAYOUTS;

export interface Page {
	href: string;
	title: string;
	/** One line under the page's title saying what it's for. */
	description: string;
	icon: Component;
	group: Group;
	/** How it sits under the top bar: `page` when left out. */
	layout?: Layout;
	/** Only the monarch may use it, as it makes requests Herald refuses a courtier: their panel leaves it out, and says so if they open it. */
	monarchOnly?: true;
	/**
	 * A count beside it in the sidebar, from the overview, only for something the monarch can act on (tasks failing, say).
	 * Counts of what nobody can bring down (decrees that failed) stay on the overview instead.
	 */
	badge?: (overview: OverviewResponse) => { count: number; tone: Tone; title: string } | null;
}

export const PAGES: Page[] = [
	{ href: "/", title: "Overview", description: "How Herald is doing right now.", icon: LayoutDashboard, group: "Monitor" },
	{ href: "/usage", title: "Usage", description: "What Claude cost, by day, model and person.", icon: CircleDollarSign, group: "Monitor" },
	{ href: "/logs", title: "Logs", description: "Herald's log, live.", icon: Activity, group: "Monitor" },
	{ href: "/users", title: "Users", description: "Everyone who has written to Herald, and the court.", icon: Users, group: "People" },
	{ href: "/inbox", title: "Inbox", description: "Every DM and mention Herald got, and what it made of each.", icon: Inbox, group: "People" },
	{ href: "/decrees", title: "Decrees", description: "Every command Herald carried out, newest first.", icon: Gavel, group: "Automation" },
	{
		href: "/tasks",
		title: "Tasks",
		description: "Decrees that keep running: listeners and timers.",
		icon: ListChecks,
		group: "Automation",
		badge: (o) => {
			const { failing, dormant } = liveCounts(o.liveTasks);
			if (failing) return { count: failing, tone: "danger", title: "failing: fix, restart or cancel them" };
			if (dormant) return { count: dormant, tone: "warning", title: "dormant: active but not running" };
			return null;
		},
	},
	{
		href: "/studio",
		title: "Studio",
		description: "Build and refine a task with Claude.",
		icon: CodeXml,
		group: "Automation",
		layout: "workspace",
		monarchOnly: true,
	},
	{ href: "/orders", title: "Orders", description: "Saved commands anyone in the court can cast by name.", icon: ScrollText, group: "Automation" },
	{ href: "/ask", title: "Ask", description: "Questions about Herald's data, answered by Claude.", icon: MessageCircleQuestionMark, group: "Tools", layout: "workspace", monarchOnly: true },
	{
		href: "/settings",
		title: "Settings",
		description: "Herald's model, the court and blocked channels; how the panel looks for you.",
		icon: Settings,
		group: "Tools",
		layout: "workspace",
	},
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
