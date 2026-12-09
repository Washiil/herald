<script lang="ts">
	import type { DecreeSummary } from "$api";
	import { lookOf } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { usd } from "#lib/format.ts";
	import { TONE_DOT } from "#lib/tones.ts";

	/**
	 * A decree as one line of a feed, opening its page: its status as a dot, what was asked, who asked and when.
	 * `compact` shows how it ended (for failures) in place of who gave it.
	 */
	let { decree, compact = false }: { decree: DecreeSummary; compact?: boolean } = $props();
	const look = $derived(lookOf({ kind: "decree", status: decree.status }));
</script>

<a href={`/decrees/${decree.id}`} class="-mx-2 flex min-w-0 items-start gap-3 rounded-md px-2 py-1.5 hover:bg-accent/60">
	<span class={["mt-1.5 size-2 shrink-0 rounded-full", TONE_DOT[look.tone]]} title={look.label}></span>
	<span class="grid min-w-0 flex-1 gap-0.5">
		<span class="truncate text-sm">{decree.text}</span>
		<span class="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
			<span class="font-mono">#{decree.id}</span>
			{#if compact && decree.outcome}
				<span class="truncate text-red-600 dark:text-red-400">{decree.outcome}</span>
			{:else}
				<span aria-hidden="true">·</span>
				<UserAvatar user={{ name: decree.by.name ?? "?", avatar: decree.by.avatar }} class="size-4 text-[8px]" />
				<span class="truncate">{decree.by.name ?? decree.by.id}</span>
			{/if}
		</span>
	</span>
	<span class="grid shrink-0 justify-items-end gap-0.5 text-xs text-muted-foreground tabular-nums">
		<RelativeTime at={decree.at} />
		<span>{usd(decree.cost)}</span>
	</span>
</a>
