<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { version } from "$app/env";
	import LoadError from "#lib/components/load-error.svelte";
	import { session } from "#lib/session.ts";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { bytes, count, duration } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";
	import SettingsGroup from "./settings-group.svelte";
	import SettingsRow from "./settings-row.svelte";

	/** Which build of the panel this is, and how Herald is doing: from the host even when a worker is stopped. */
	const host = createQuery(() => ({ ...queries.fleetHealth(), enabled: session.isMonarch }));
	const bot = createQuery(() => queries.bot());
	const health = $derived(host.data);
	/** The build's version is when it was built (SvelteKit's default, in ms), so it reads as a date too. */
	const built = /^\d{12,}$/.test(version) ? new Date(Number(version)).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : null;
</script>

<SettingsGroup title={bot.data?.name ?? "Herald"}>
	{#if !session.isMonarch}
		<SettingsRow label="Bot status" description="Only the monarch can view host metrics." />
	{:else if host.isError}
		<div class="p-4"><LoadError what="bot status" error={host.error} retry={host.refetch} /></div>
	{:else if !health}
		<div class="p-4"><Skeleton class="h-40 w-full" /></div>
	{:else}
		<SettingsRow label="Discord" description={`In ${count(health.guilds)} server${health.guilds === 1 ? "" : "s"}.`}>
			<span class={health.ready ? "text-success" : "text-muted-foreground"}>{health.ready ? "Online" : "Offline"}</span>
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
	{/if}
</SettingsGroup>

<SettingsGroup title="This panel">
	<SettingsRow label="Build" description={built ? `Built ${built}.` : "The panel's own version."}>
		<span class="font-mono text-xs text-muted-foreground">{version}</span>
	</SettingsRow>
</SettingsGroup>
