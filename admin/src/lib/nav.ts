/** Every page of the panel, for the sidebar and the ⌘K palette. */
import type { Component } from "svelte";
import Activity from "@lucide/svelte/icons/activity";
import Bot from "@lucide/svelte/icons/bot";
import CircleDollarSign from "@lucide/svelte/icons/circle-dollar-sign";
import Gavel from "@lucide/svelte/icons/gavel";
import Inbox from "@lucide/svelte/icons/inbox";
import LayoutDashboard from "@lucide/svelte/icons/layout-dashboard";
import ListChecks from "@lucide/svelte/icons/list-checks";
import ScrollText from "@lucide/svelte/icons/scroll-text";
import Settings from "@lucide/svelte/icons/settings";
import Sparkles from "@lucide/svelte/icons/sparkles";
import Users from "@lucide/svelte/icons/users";

export interface Page {
	href: string;
	title: string;
	icon: Component;
	/** Only the monarch may use it, as it makes requests Herald refuses a courtier: their panel leaves it out, and says so if they open it. */
	monarchOnly?: true;
}

export const PAGES: Page[] = [
	{ href: "/", title: "Overview", icon: LayoutDashboard },
	{ href: "/usage", title: "Usage", icon: CircleDollarSign },
	{ href: "/users", title: "Users", icon: Users },
	{ href: "/inbox", title: "Inbox", icon: Inbox },
	{ href: "/decrees", title: "Decrees", icon: Gavel },
	{ href: "/tasks", title: "Tasks", icon: ListChecks },
	{ href: "/orders", title: "Orders", icon: ScrollText },
	{ href: "/ask", title: "Ask", icon: Sparkles, monarchOnly: true },
	{ href: "/logs", title: "Logs", icon: Activity },
	{ href: "/settings", title: "Settings", icon: Settings },
];

/** The pages someone may use: every one for the monarch, those that change nothing for a courtier. */
export const pagesFor = (monarch: boolean): Page[] => PAGES.filter((p) => monarch || !p.monarchOnly);

/** The page `pathname` is on (its own or a parent's, like /tasks for /tasks/t1abc). */
export function pageOf(pathname: string): Page | undefined {
	return PAGES.find((p) => (p.href === "/" ? pathname === "/" : pathname === p.href || pathname.startsWith(`${p.href}/`)));
}

export const BRAND = Bot;
