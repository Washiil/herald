/**
 * The panel's semantic colours, in one place: what a badge, a status dot or an icon chip looks like in each
 * tone. Tinted backgrounds with same-hue text, chosen to stay readable in light and dark mode. A new tone is
 * an entry in each map.
 */
export type Tone = "success" | "danger" | "warning" | "info" | "accent" | "gold" | "neutral" | "muted";

/** A badge or pill: border, tinted background and text. */
export const TONE_BADGE: Record<Tone, string> = {
	success: "border-emerald-600/20 bg-emerald-500/10 text-emerald-700 dark:border-emerald-400/20 dark:text-emerald-300",
	danger: "border-red-600/20 bg-red-500/10 text-red-700 dark:border-red-400/25 dark:text-red-300",
	warning: "border-amber-600/25 bg-amber-500/12 text-amber-800 dark:border-amber-400/25 dark:text-amber-300",
	info: "border-sky-600/20 bg-sky-500/10 text-sky-700 dark:border-sky-400/20 dark:text-sky-300",
	accent: "border-primary/20 bg-primary/10 text-primary",
	gold: "border-yellow-600/30 bg-yellow-400/20 text-yellow-800 dark:border-yellow-300/25 dark:bg-yellow-300/12 dark:text-yellow-200",
	neutral: "border-border bg-muted text-foreground/80",
	muted: "border-border border-dashed text-muted-foreground",
};

/** A small dot in the tone's colour. */
export const TONE_DOT: Record<Tone, string> = {
	success: "bg-emerald-500",
	danger: "bg-red-500",
	warning: "bg-amber-500",
	info: "bg-sky-500",
	accent: "bg-primary",
	gold: "bg-yellow-500",
	neutral: "bg-muted-foreground/60",
	muted: "bg-muted-foreground/30",
};

/** A square chip behind an icon (on figure cards and empty states). */
export const TONE_CHIP: Record<Tone, string> = {
	success: "bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
	danger: "bg-red-500/12 text-red-600 dark:text-red-400",
	warning: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
	info: "bg-sky-500/12 text-sky-600 dark:text-sky-400",
	accent: "bg-primary/12 text-primary",
	gold: "bg-yellow-400/20 text-yellow-700 dark:text-yellow-300",
	neutral: "bg-muted text-foreground/70",
	muted: "bg-muted text-muted-foreground",
};

/** Text in the tone's colour, e.g. a failure count. */
export const TONE_TEXT: Record<Tone, string> = {
	success: "text-emerald-700 dark:text-emerald-400",
	danger: "text-red-600 dark:text-red-400",
	warning: "text-amber-700 dark:text-amber-400",
	info: "text-sky-700 dark:text-sky-400",
	accent: "text-primary",
	gold: "text-yellow-700 dark:text-yellow-300",
	neutral: "text-foreground",
	muted: "text-muted-foreground",
};
