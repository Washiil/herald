/**
 * Settings' sections, in the order its menu lists them under each group: a new section is a component in this folder
 * and an entry here. Each opens at its own #hash (and at any of its `anchors`), so a link can point straight at one.
 */
import type { Component } from "svelte";
import About from "./about.svelte";
import Account from "./account.svelte";
import Appearance from "./appearance.svelte";
import BlockedChannels from "./blocked-channels.svelte";
import Court from "./court.svelte";
import General from "./general.svelte";

export const SECTION_GROUPS = ["Herald", "You", "About"] as const;

export interface Section {
	id: string;
	group: (typeof SECTION_GROUPS)[number];
	title: string;
	/** A line under its title saying what it's for. */
	description: string;
	component: Component;
	/** Other hashes that open it: the ids of groups inside it, like #model, which the overview links to. */
	anchors?: string[];
}

export const SECTIONS: Section[] = [
	{ id: "general", group: "Herald", title: "General", description: "How Herald thinks. Changes apply to its next Claude call, without a restart.", component: General, anchors: ["model"] },
	{ id: "court", group: "Herald", title: "Court", description: "Who may command Herald besides the monarch. Removing a courtier cancels their tasks.", component: Court },
	{
		id: "channels",
		group: "Herald",
		title: "Blocked channels",
		description: "Herald stays out of these: it ignores commands there, and no task or call may read or act in them.",
		component: BlockedChannels,
	},
	{ id: "appearance", group: "You", title: "Appearance", description: "How the panel looks for you.", component: Appearance },
	{ id: "account", group: "You", title: "Account", description: "Who's signed in to the panel.", component: Account },
	{ id: "about", group: "About", title: "Build & status", description: "How Herald is doing, and which build of the panel this is.", component: About },
];

/** The section a URL's hash (without its #) opens: by its id or one of its anchors, else the first. */
export function sectionOf(hash: string): Section {
	return SECTIONS.find((s) => s.id === hash || s.anchors?.includes(hash)) ?? SECTIONS[0]!;
}
