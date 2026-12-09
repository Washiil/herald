<script lang="ts">
	import { type BadgeFor, lookOf } from "#lib/badges.ts";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { TONE_BADGE } from "#lib/tones.ts";
	import { cn } from "#lib/utils.js";

	let { class: className, title, ...props }: BadgeFor & { class?: string; title?: string } = $props();
	const look = $derived(lookOf(props as BadgeFor));
</script>

<Badge variant="outline" class={cn(TONE_BADGE[look.tone], className)} {title}>
	{#if look.icon}<look.icon />{/if}
	{look.label}
</Badge>
