<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import type { DecreeSummary } from "$api";
	import { lookOf } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import { usd } from "#lib/format.ts";
	import { TONE_DOT } from "#lib/tones.ts";

	/**
	 * A decree as one row of a panel's list, opening its page: its status as a dot and what was asked, then who asked,
	 * what it cost and when, on one line. `failure` puts how it ended under what was asked, with who and when (its red
	 * dot says it failed; the reason is history, not an alarm).
	 */
	let { decree, failure = false }: { decree: DecreeSummary; failure?: boolean } = $props();
	const look = $derived(lookOf({ kind: "decree", status: decree.status }));
	const by = $derived(decree.by.name ?? decree.by.id);
</script>

<a href={scopedPath(`/decrees/${decree.id}`)} class="flex min-w-0 items-center gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50">
	<span class={["size-1.5 shrink-0 rounded-full", failure && "self-start mt-2", TONE_DOT[look.tone]]} title={look.label}></span>
	{#if failure}
		<span class="grid min-w-0 flex-1 gap-0.5">
			<span class="truncate" title={decree.text}>{decree.text}</span>
			{#if decree.outcome}<span class="truncate text-xs text-muted-foreground" title={decree.outcome}>{decree.outcome}</span>{/if}
			<span class="truncate text-xs text-muted-foreground">{by} · <RelativeTime at={decree.at} /></span>
		</span>
	{:else}
		<span class="min-w-0 flex-1 truncate" title={decree.text}>{decree.text}</span>
		<span class="hidden w-28 min-w-0 shrink-0 items-center gap-1.5 text-xs text-muted-foreground sm:flex">
			<UserAvatar user={{ name: decree.by.name ?? "?", avatar: decree.by.avatar }} class="size-4 text-[8px]" />
			<span class="truncate">{by}</span>
		</span>
		<span class="w-14 shrink-0 text-right text-xs text-muted-foreground tabular-nums">{usd(decree.cost)}</span>
		<span class="w-20 shrink-0 text-right text-xs text-muted-foreground"><RelativeTime at={decree.at} precise /></span>
	{/if}
</a>
