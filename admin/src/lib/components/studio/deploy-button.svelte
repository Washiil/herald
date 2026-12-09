<script lang="ts">
	import PenLine from "@lucide/svelte/icons/pen-line";
	import Play from "@lucide/svelte/icons/play";
	import Save from "@lucide/svelte/icons/save";
	import Upload from "@lucide/svelte/icons/upload";
	import type { Component } from "svelte";
	import GuildPicker from "#lib/components/studio/guild-picker.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import type { DeployAction } from "#lib/studio/deploy.ts";

	/**
	 * The title bar's Start, Start again, Update or Rename for a task, Save or Update for an order (see deployButton; `why`
	 * says why it can't), and before a start, the server to start it in when Herald is in more than one (`guildId`, null
	 * for the home one).
	 */
	let {
		action,
		why,
		deploying,
		guildId,
		onguild,
		onclick,
	}: {
		action: DeployAction;
		why: string | null;
		deploying: boolean;
		guildId: string | null;
		onguild: (id: string) => void;
		onclick: () => void;
	} = $props();
	/** How each action reads. */
	const LOOKS: Record<DeployAction, { label: string; busy: string; icon: Component; title: string }> = {
		start: { label: "Start task", busy: "Starting…", icon: Play, title: "Save the code as a task and run its setup now" },
		again: { label: "Start again", busy: "Starting…", icon: Play, title: "Its task has ended: start a new one from this code" },
		update: { label: "Update task", busy: "Updating…", icon: Upload, title: "Swap the task's code for this one now (if its new setup fails, it keeps the old one)" },
		rename: { label: "Rename task", busy: "Renaming…", icon: PenLine, title: "Only the name changed: the task's description changes, and its code runs on as it is" },
		save: { label: "Save order", busy: "Saving…", icon: Save, title: "Save the code as an order, cast by its name" },
		resave: { label: "Update order", busy: "Saving…", icon: Upload, title: "Save this code (and description) as the order's" },
	};
	const look = $derived(LOOKS[action]);
</script>

{#if action === "start" || action === "again"}<GuildPicker {guildId} label="Start it in" {onguild} />{/if}
<span title={why ?? look.title}>
	<Button size="sm" class="shrink-0" disabled={why !== null} {onclick}><look.icon />{deploying ? look.busy : look.label}</Button>
</span>
