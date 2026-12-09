/**
 * The panel's semantic colours, in one place: what a badge, a status dot or a figure looks like in each tone. Greys
 * for most things, red for what failed or needs acting on, green for what runs or worked, amber for a warning; blue
 * (info) and orange (halted) only tell a task's states apart. The colours are layout.css's tokens, so they follow light
 * and dark mode. A new tone is an entry in each map.
 */
export type Tone = "success" | "danger" | "warning" | "info" | "halted" | "neutral" | "outline" | "muted";

/** A badge or pill: border, tinted background and text. */
export const TONE_BADGE: Record<Tone, string> = {
	success: "border-success/25 bg-success/10 text-success",
	danger: "border-destructive/25 bg-destructive/10 text-destructive",
	warning: "border-warning/25 bg-warning/10 text-warning",
	info: "border-info/25 bg-info/10 text-info",
	halted: "border-halted/25 bg-halted/10 text-halted",
	/** Worth noticing, without a colour of its own. */
	neutral: "border-border bg-muted text-foreground/85",
	/** A plain label that needn't stand out. */
	outline: "border-border text-muted-foreground",
	/** What's over or doesn't count: ended, ignored, a stranger. */
	muted: "border-border border-dashed text-faint",
};

/** A small dot in the tone's colour. */
export const TONE_DOT: Record<Tone, string> = {
	success: "bg-success",
	danger: "bg-destructive",
	warning: "bg-warning",
	info: "bg-info",
	halted: "bg-halted",
	neutral: "bg-muted-foreground",
	outline: "bg-faint",
	muted: "bg-faint/60",
};

/** Text in the tone's colour, e.g. a failure count. */
export const TONE_TEXT: Record<Tone, string> = {
	success: "text-success",
	danger: "text-destructive",
	warning: "text-warning",
	info: "text-info",
	halted: "text-halted",
	neutral: "text-foreground",
	outline: "text-muted-foreground",
	muted: "text-faint",
};
