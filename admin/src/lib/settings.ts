/**
 * Settings' sections, in the order its menu lists them and the #hash each opens at (and any of its
 * `anchors`), so a link (or the ⌘K palette) can point straight at one. Each section's body is a component, listed in
 * components/settings/sections.ts: a new section is an entry here and one there.
 */
export const SECTIONS = [
	{ id: "general", title: "General", description: "Model and effort for this server. Changes apply to the next Claude call.", anchors: ["model"] },
	{ id: "court", title: "Court", description: "Who may command Herald besides the monarch, and the powers granted each. Removing a courtier cancels their tasks and takes their powers." },
	{
		id: "channels",
		title: "Blocked channels",
		description: "Herald stays out of these: it ignores commands there, and no task or call may read or act in them.",
	},
] as const satisfies readonly {
	id: string;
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

export const PROFILE_SECTIONS = [
	{ id: "account", title: "Account", description: "Who's signed in to the panel." },
	{ id: "appearance", title: "Appearance", description: "How the panel looks for you." },
	{ id: "about", title: "Build & status", description: "How Herald is doing, and which build of the panel this is." },
] as const;
export type ProfileTab = (typeof PROFILE_SECTIONS)[number]["id"];
