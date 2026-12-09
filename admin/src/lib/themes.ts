/** The panel's colour modes, as the menu under your name and Settings' Appearance offer them. */
import Monitor from "@lucide/svelte/icons/monitor";
import Moon from "@lucide/svelte/icons/moon";
import Sun from "@lucide/svelte/icons/sun";

export const THEMES = [
	{ value: "dark", label: "Dark", icon: Moon },
	{ value: "light", label: "Light", icon: Sun },
	{ value: "system", label: "System", icon: Monitor },
] as const;
export type Theme = (typeof THEMES)[number]["value"];
