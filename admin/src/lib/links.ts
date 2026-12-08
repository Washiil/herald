/**
 * Which links in Claude's answers may be followed. Answers can echo text people wrote on Discord, so a
 * link is only a link if it goes to a web page or an email address, or stays within the panel. Pure, so
 * `bun test` can check it.
 */

const ALLOWED = new Set(["http:", "https:", "mailto:"]);

/**
 * `url` if it's safe to use as a link, else null. Browsers ignore whitespace and control characters
 * inside a scheme ("java\tscript:"), so they're removed before it's judged. Protocol-relative URLs
 * ("//elsewhere") aren't relative to the panel, so they need a scheme like any other site.
 */
export function safeHref(url: unknown): string | null {
	if (typeof url !== "string") return null;
	// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what's being removed
	const cleaned = url.replace(/[\u0000- \u007f-\u009f]/g, "");
	if (!cleaned) return null;
	const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(cleaned);
	if (scheme) return ALLOWED.has(`${scheme[1]!.toLowerCase()}:`) ? cleaned : null;
	return cleaned.startsWith("//") || cleaned.startsWith("\\") ? null : cleaned;
}

/** Whether a safe link leaves the panel (and so opens in a new tab). */
export function isExternal(href: string): boolean {
	return /^(https?|mailto):/i.test(href);
}
