/** Every page of the panel, for the sidebar and the ⌘K palette. `ready: false` pages show "coming soon" for now. */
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
	ready: boolean;
}

export const PAGES: Page[] = [
	{ href: "/", title: "Overview", icon: LayoutDashboard, ready: true },
	{ href: "/usage", title: "Usage", icon: CircleDollarSign, ready: false },
	{ href: "/users", title: "Users", icon: Users, ready: false },
	{ href: "/inbox", title: "Inbox", icon: Inbox, ready: false },
	{ href: "/decrees", title: "Decrees", icon: Gavel, ready: false },
	{ href: "/tasks", title: "Tasks", icon: ListChecks, ready: false },
	{ href: "/orders", title: "Orders", icon: ScrollText, ready: false },
	{ href: "/ask", title: "Ask", icon: Sparkles, ready: false },
	{ href: "/logs", title: "Logs", icon: Activity, ready: true },
	{ href: "/settings", title: "Settings", icon: Settings, ready: false },
];

/** The page `pathname` is on (its own or a parent's, like /tasks for /tasks/t1abc). */
export function pageOf(pathname: string): Page | undefined {
	return PAGES.find((p) => (p.href === "/" ? pathname === "/" : pathname === p.href || pathname.startsWith(`${p.href}/`)));
}

export const BRAND = Bot;
