/**
 * Settings' sections, in the order its menu lists them under each group, and the #hash each opens at (and any of its
 * `anchors`), so a link (or the ⌘K palette) can point straight at one. Each section's body is a component, listed in
 * components/settings/sections.ts: a new section is an entry here and one there.
 */
export const SECTION_GROUPS = ["Herald", "You", "About"] as const;

export const SECTIONS = [
	{ id: "general", group: "Herald", title: "General", description: "How Herald thinks. Changes apply to its next Claude call, without a restart.", anchors: ["model"] },
	{ id: "court", group: "Herald", title: "Court", description: "Who may command Herald besides the monarch, and the powers granted each. Removing a courtier cancels their tasks and takes their powers." },
	{
		id: "channels",
		group: "Herald",
		title: "Blocked channels",
		description: "Herald stays out of these: it ignores commands there, and no task or call may read or act in them.",
	},
	{ id: "appearance", group: "You", title: "Appearance", description: "How the panel looks for you." },
	{ id: "account", group: "You", title: "Account", description: "Who's signed in to the panel." },
	{ id: "about", group: "About", title: "Build & status", description: "How Herald is doing, and which build of the panel this is." },
] as const satisfies readonly {
	id: string;
	group: (typeof SECTION_GROUPS)[number];
	title: string;
	/** A line under its title saying what it's for. */
	description: string;
	/** Other hashes that open it: the ids of groups inside it, like #model, which the overview links to. */
	anchors?: readonly string[];
}[];

export type Section = (typeof SECTIONS)[number];
export type SectionId = Section["id"];

/** The ids of groups inside a section that a hash may name. */
export const anchorsOf = (s: Section): readonly string[] => ("anchors" in s ? s.anchors : []);

/** The section a URL's hash (without its #) opens: by its id or one of its anchors, else the first. */
export function sectionOf(hash: string): Section {
	return SECTIONS.find((s) => s.id === hash || anchorsOf(s).includes(hash)) ?? SECTIONS[0];
}
