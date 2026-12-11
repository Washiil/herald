<script lang="ts">
	import Play from "@lucide/svelte/icons/play";
	import RotateCw from "@lucide/svelte/icons/rotate-cw";
	import Square from "@lucide/svelte/icons/square";
	import type { FleetServer, WorkerAction } from "$api";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";

	/**
	 * Starting, stopping and restarting a server's worker: the monarch's. A running one may be restarted or stopped (each
	 * asked first), one stopped or crashed started.
	 */
	let { server, size = "sm" }: { server: FleetServer; size?: "sm" | "default" } = $props();

	const DONE: Record<WorkerAction, string> = { start: "Started", stop: "Stopped", restart: "Restarted" };
	const act = action({
		run: (what: WorkerAction) => api.send<FleetServer>("POST", `/api/fleet/${server.id}/${what}`),
		affects: ["fleet"],
		done: (_, what) => `${DONE[what]} ${server.name}.`,
	});
	const live = $derived(server.status === "running" || server.status === "starting");
	let stopping = $state(false);
	let restarting = $state(false);
</script>

<MonarchOnly>
	{#if live}
		<Button variant="outline" {size} disabled={act.isPending} onclick={() => (restarting = true)}><RotateCw /> Restart</Button>
		<Button variant="outline" {size} disabled={act.isPending} onclick={() => (stopping = true)}><Square /> Stop</Button>
	{:else if server.status !== "unavailable"}
		<Button {size} disabled={act.isPending} onclick={() => act.mutate("start")}><Play /> {act.isPending ? "Starting…" : "Start"}</Button>
	{/if}
	<ConfirmDialog
		bind:open={restarting}
		title={`Restart ${server.name}?`}
		description="Its worker starts afresh: its tasks pause and start again, and whatever it's doing right now (a decree, a Studio turn) is cut off."
		confirm="Restart"
		onconfirm={() => act.mutate("restart")}
	/>
	<ConfirmDialog
		bind:open={stopping}
		title={`Stop ${server.name}?`}
		description={`Herald stops answering in ${server.name} and its tasks pause until you start it again; restarting Herald doesn't. Nothing is lost.`}
		confirm="Stop"
		onconfirm={() => act.mutate("stop")}
	/>
</MonarchOnly>
