<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { version } from "$app/env";
	import OnlineStatus from "#lib/components/online-status.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { bytes, count, duration, modelName } from "#lib/format.ts";
	import { effortPhrase } from "#lib/models.ts";
	import { queries } from "#lib/queries.ts";
	import SettingsGroup from "./settings-group.svelte";
	import SettingsRow from "./settings-row.svelte";

	/** Which build of the panel this is, and how Herald is doing: the overview's health, in full. */
	const overview = createQuery(() => queries.overview());
	const bot = createQuery(() => queries.bot());
	const health = $derived(overview.data?.health);
	/** The build's version is when it was built (SvelteKit's default, in ms), so it reads as a date too. */
	const built = /^\d{12,}$/.test(version) ? new Date(Number(version)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;
</script>

<SettingsGroup title="Herald">
	{#if !health || !overview.data}
		<div class="p-4"><Skeleton class="h-40 w-full" /></div>
	{:else}
		<SettingsRow label={bot.data?.name ?? "Herald"} description={`In ${count(health.guilds)} server${health.guilds === 1 ? "" : "s"}.`}>
			<OnlineStatus />
		</SettingsRow>
		<SettingsRow label="Up for" description="Since Herald last started.">
			<span class="text-muted-foreground tabular-nums">{duration(health.uptimeSeconds)}</span>
		</SettingsRow>
		<SettingsRow label="Gateway ping" description="The round trip of Discord's heartbeat.">
			<span class="text-muted-foreground tabular-nums">{health.pingMs >= 0 ? `${health.pingMs} ms` : "Not yet measured"}</span>
		</SettingsRow>
		<SettingsRow label="Memory" description="What Herald's process holds.">
			<span class="text-muted-foreground tabular-nums">{bytes(health.memoryBytes)}</span>
		</SettingsRow>
		<SettingsRow label="Model">
			{#snippet details()}Decrees use it now. <a href="#model" class="underline-offset-2 hover:text-foreground hover:underline">Change it</a>{/snippet}
			<span class="text-muted-foreground">{modelName(overview.data.model.model)} · {effortPhrase(overview.data.model.effort)}</span>
		</SettingsRow>
	{/if}
</SettingsGroup>

<SettingsGroup title="This panel">
	<SettingsRow label="Build" description={built ? `Built ${built}.` : "The panel's own version."}>
		<span class="font-mono text-xs text-muted-foreground">{version}</span>
	</SettingsRow>
</SettingsGroup>
