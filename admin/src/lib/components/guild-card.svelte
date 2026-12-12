<script lang="ts">
	import ArrowRight from "@lucide/svelte/icons/arrow-right";
	import type { FleetGuild } from "$api";
	import { lookOf, WORKER_HINT } from "#lib/badges.ts";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import ServerMark from "#lib/components/server-mark.svelte";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import WorkerActions from "#lib/components/worker-actions.svelte";
	import { ago, count, duration, modelName, plural, usd } from "#lib/format.ts";
	import { scopedPath } from "#lib/guild.ts";
	import { time } from "#lib/time.svelte.ts";
	import { TONE_DOT, TONE_TEXT } from "#lib/tones.ts";

	/**
	 * One server on the Guilds page: its name and worker's state; while it runs, its court, tasks, decrees and spend at a
	 * glance; else why it isn't running (a crash's error); then opening it, and starting, stopping or restarting its worker.
	 * `current`: it's the server this panel is open on.
	 */
	let { guild, current }: { guild: FleetGuild; current: boolean } = $props();
	const look = $derived(lookOf({ kind: "worker", status: guild.status }));
	const s = $derived(guild.summary);
	/** Under its name: its id, how many are in it and how long its worker has been up. */
	const facts = $derived(
		[guild.members === null ? null : plural(guild.members, "member"), guild.since ? `up ${duration((time.now - guild.since) / 1000)}` : null].filter(Boolean),
	);
</script>

{#snippet figure(label: string, value: string, note: string | null, alarm = false)}
	<div class="grid min-w-0 content-start gap-0.5 bg-card px-4 py-3">
		<span class="truncate text-xs text-muted-foreground">{label}</span>
		<span class="truncate text-lg font-semibold tracking-tight tabular-nums">{value}</span>
		<span class={["truncate text-xs", alarm ? "text-destructive" : "text-faint"]}>{note ?? "\u00a0"}</span>
	</div>
{/snippet}

<article class={["flex min-w-0 flex-col rounded-lg border bg-card", guild.status === "crashed" && "border-destructive/25"]} aria-label={guild.name}>
	<header class="flex min-w-0 items-start gap-3 p-4">
		<ServerMark server={guild} class="size-9" />
		<div class="grid min-w-0 flex-1 gap-0.5">
			<div class="flex min-w-0 items-center gap-2">
				<h2 class="truncate font-medium">{guild.name}</h2>
				{#if current}<Badge variant="outline" class="text-muted-foreground">Open here</Badge>{/if}
			</div>
			<span class="truncate text-xs text-muted-foreground"><span class="font-mono">{guild.id}</span>{#each facts as fact (fact)}{` · ${fact}`}{/each}</span>
		</div>
		<span class={["inline-flex shrink-0 items-center gap-1.5 text-xs", guild.status === "running" ? "text-muted-foreground" : TONE_TEXT[look.tone]]} title={WORKER_HINT[guild.status]}>
			<span class={["size-1.5 rounded-full", TONE_DOT[look.tone], guild.status === "running" && "ring-3 ring-success/15", guild.status === "starting" && "animate-pulse"]}></span>
			{look.label}
		</span>
	</header>

	{#if s}
		<div class="grid grid-cols-2 gap-px border-y bg-border sm:grid-cols-4">
			{@render figure("Courtiers", count(s.courtiers), null)}
			{@render figure(
				"Active tasks",
				count(s.tasks.active),
				s.tasks.failing ? `${count(s.tasks.failing)} failing` : s.tasks.dormant ? `${count(s.tasks.dormant)} dormant` : null,
				s.tasks.failing > 0,
			)}
			{@render figure("Decrees, 24h", count(s.decrees.decrees), s.decrees.failed ? `${count(s.decrees.failed)} failed` : null, s.decrees.failed > 0)}
			{@render figure("Spend today", usd(s.spend.today), `${usd(s.spend.lastSevenDays)} in 7 days`)}
		</div>
	{:else}
		<div class="border-y px-4 py-3 text-xs">
			{#if guild.crash}
				<p class="font-mono text-destructive wrap-anywhere">{guild.crash.error}</p>
				<p class="mt-1 text-muted-foreground">
					Crashed <RelativeTime at={guild.crash.at} />, {guild.crash.failures}× in a row ·
					{guild.crash.retryAt === null ? "Herald gave up retrying" : guild.crash.retryAt > time.now ? `next try ${ago(guild.crash.retryAt, time.now)}` : "retrying"}
				</p>
			{:else if guild.status === "running"}
				<p class="text-muted-foreground">Its worker didn't answer in time: its figures show on the next refresh.</p>
			{:else}
				<p class="text-muted-foreground">{WORKER_HINT[guild.status]}</p>
			{/if}
		</div>
	{/if}

	<footer class="mt-auto flex min-w-0 flex-wrap items-center gap-2 px-4 py-3">
		<span class="mr-auto truncate text-xs text-faint">{s ? `${modelName(s.model.model)} · ${s.model.effort} effort` : ""}</span>
		<WorkerActions server={guild} />
		{#if current}
			<Button variant="ghost" size="sm" href={scopedPath("/")}>Open <ArrowRight /></Button>
		{:else}
			<Button variant="ghost" size="sm" href={scopedPath("/", { guild: guild.id })} data-sveltekit-reload>Open <ArrowRight /></Button>
		{/if}
	</footer>
</article>
