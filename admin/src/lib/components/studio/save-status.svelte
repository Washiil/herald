<script lang="ts">
	import CloudCheck from "@lucide/svelte/icons/cloud-check";
	import CloudExclamationPoint from "@lucide/svelte/icons/cloud-exclamation-point";
	import CloudUpload from "@lucide/svelte/icons/cloud-upload";
	import type { Component } from "svelte";
	import type { Autosave, SaveStatus } from "#lib/autosave.svelte.ts";

	/** Whether the Studio's draft and title are saved, quietly; a failed save says why, and tries again when clicked. */
	let { saver }: { saver: Pick<Autosave<never>, "status" | "error" | "flush"> } = $props();

	/** How each state reads (idle: nothing typed yet, so nothing to say). Waiting for typing to pause counts as saving. */
	const LOOKS: Record<Exclude<SaveStatus, "idle">, { label: string; icon: Component }> = {
		waiting: { label: "Saving…", icon: CloudUpload },
		saving: { label: "Saving…", icon: CloudUpload },
		saved: { label: "Saved", icon: CloudCheck },
		failed: { label: "Couldn't save", icon: CloudExclamationPoint },
	};
	const look = $derived(saver.status === "idle" ? null : LOOKS[saver.status]);
</script>

{#if look && saver.status === "failed"}
	<button
		type="button"
		class="flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs text-destructive hover:bg-destructive/10"
		title={`${saver.error ?? "It didn't save."} Click to try again.`}
		onclick={() => void saver.flush()}
	>
		<look.icon class="size-4" /><span class="hidden sm:inline">{look.label}</span>
	</button>
{:else if look}
	<span class="flex shrink-0 items-center gap-1.5 px-2 text-xs text-muted-foreground" role="status" title="The draft and title save as you type">
		<look.icon class="size-4" /><span class="hidden sm:inline">{look.label}</span>
	</span>
{/if}
