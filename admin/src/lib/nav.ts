/** Every page of the panel, for the sidebar, the page headers and the ⌘K palette. */
import type { Component } from "svelte";
import type { OverviewResponse } from "$api";
import { localPath } from "./guild.ts";
import { liveCounts } from "./tasks.ts";
import type { Tone } from "./tones.ts";
import Activity from "@lucide/svelte/icons/activity";
import Boxes from "@lucide/svelte/icons/boxes";
import CircleDollarSign from "@lucide/svelte/icons/circle-dollar-sign";
import CodeXml from "@lucide/svelte/icons/code-xml";
import Gavel from "@lucide/svelte/icons/gavel";
import Inbox from "@lucide/svelte/icons/inbox";
import LayoutDashboard from "@lucide/svelte/icons/layout-dashboard";
import ListChecks from "@lucide/svelte/icons/list-checks";
import MessageCircleQuestionMark from "@lucide/svelte/icons/message-circle-question-mark";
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
	/**
	 * A count beside it in the sidebar, from the overview, only for something the monarch can act on (tasks failing, say).
	 * Counts of what nobody can bring down (decrees that failed) stay on the overview instead.
	 */
	badge?: (overview: OverviewResponse) => { count: number; tone: Tone; title: string } | null;
	/** Only the monarch's: left out of the sidebar and the palette for the court (and while viewing the panel as one of them). */
	monarchOnly?: boolean;
}

export const PAGES: Page[] = [
	{ href: "/", title: "Overview", description: "How Herald is doing right now.", icon: LayoutDashboard, group: "Monitor" },
	{ href: "/usage", title: "Usage", description: "What Claude cost, by day, model and person.", icon: CircleDollarSign, group: "Monitor" },
	{ href: "/logs", title: "Logs", description: "Herald's log, live.", icon: Activity, group: "Monitor" },
	{ href: "/users", title: "Users", description: "Everyone who has written to Herald, and the court.", icon: Users, group: "People" },
	{ href: "/inbox", title: "Inbox", description: "Every DM and mention Herald got, and what it made of each.", icon: Inbox, group: "People" },
	{ href: "/decrees", title: "Decrees", description: "Every decree given to Herald, newest first.", icon: Gavel, group: "Automation" },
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
	},
	{ href: "/ask", title: "Ask", description: "Questions about Herald's data, answered by Claude.", icon: MessageCircleQuestionMark, group: "Tools", layout: "workspace" },
	{
		href: "/guilds",
		title: "Guilds",
		description: "Every server Herald is in: how each is doing, and its worker started, stopped or restarted.",
		icon: Boxes,
		group: "Tools",
		monarchOnly: true,
	},
	{
		href: "/settings",
		title: "Settings",
		description: "Herald's model, the court and blocked channels; how the panel looks for you.",
		icon: Settings,
		group: "Tools",
		layout: "workspace",
	},
];

/**
 * The pages by sidebar section, as someone sees them (sections left empty are left out). Every page but the monarch's own is
 * the whole court's: what only the monarch may do on one sits behind MonarchOnly, and what changes a task behind CanChange.
 */
export function pageGroups(monarch: boolean): { group: Group; pages: Page[] }[] {
	return GROUPS.map((group) => ({
		group,
		pages: PAGES.filter((p) => p.group === group && (monarch || !p.monarchOnly)),
	})).filter((g) => g.pages.length);
}

/** The page a URL's path is on (its own or a parent's, like /tasks for /tasks/t1abc), its scope aside. */
export function pageOf(pathname: string): Page | undefined {
	const local = localPath(pathname);
	return PAGES.find((p) => (p.href === "/" ? local === "/" : local === p.href || local.startsWith(`${p.href}/`)));
}
