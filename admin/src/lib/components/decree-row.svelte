<script lang="ts">
	import type { DecreeSummary } from "$api";
	import { lookOf } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { usd } from "#lib/format.ts";
	import { TONE_DOT } from "#lib/tones.ts";

	/**
	 * A decree as one item of a feed, opening its page: its status as a dot, what was asked (two lines at most), then its
	 * number, who asked, when and what it cost. `compact` shows how it ended (for failures) in place of who asked.
	 */
	let { decree, compact = false }: { decree: DecreeSummary; compact?: boolean } = $props();
	const look = $derived(lookOf({ kind: "decree", status: decree.status }));
</script>

<a href={`/decrees/${decree.id}`} class="-mx-2 flex min-w-0 items-start gap-3 rounded-md px-2 py-2 hover:bg-accent/60">
	<span class={["mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[look.tone]]} title={look.label}></span>
	<span class="grid min-w-0 flex-1 gap-1">
		<span class="line-clamp-2 text-sm wrap-anywhere" title={decree.text}>{decree.text}</span>
		{#if compact && decree.outcome}
			<span class="line-clamp-2 text-xs wrap-anywhere text-red-600 dark:text-red-400" title={decree.outcome}>{decree.outcome}</span>
		{/if}
		<span class="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
			<span class="font-mono">#{decree.id}</span>
			{#if !compact}
				<span aria-hidden="true">·</span>
				<UserAvatar user={{ name: decree.by.name ?? "?", avatar: decree.by.avatar }} class="size-4 text-[8px]" />
				<span class="truncate">{decree.by.name ?? decree.by.id}</span>
			{/if}
			<span aria-hidden="true">·</span>
			<RelativeTime at={decree.at} precise />
			<span aria-hidden="true">·</span>
			<span class="tabular-nums">{usd(decree.cost)}</span>
		</span>
	</span>
</a>
