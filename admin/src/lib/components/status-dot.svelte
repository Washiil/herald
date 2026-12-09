<script lang="ts">
	import { type BadgeFor, lookOf } from "#lib/badges.ts";
	import { TONE_DOT } from "#lib/tones.ts";
	import { cn } from "#lib/utils.js";

	/**
	 * A status as a small dot in its colour and a plain word: the quiet form, for statuses that are history rather than
	 * something to act on (how a decree ended). Statuses that call for a look (a task's state) keep their badge.
	 */
	let { class: className, title, ...props }: BadgeFor & { class?: string; title?: string } = $props();
	const look = $derived(lookOf(props as BadgeFor));
</script>

<span class={cn("inline-flex items-center gap-1.5 align-middle text-xs whitespace-nowrap text-muted-foreground", className)} {title}>
	<span class={["size-1.5 shrink-0 rounded-full", TONE_DOT[look.tone]]} aria-hidden="true"></span>
	{look.label}
</span>
