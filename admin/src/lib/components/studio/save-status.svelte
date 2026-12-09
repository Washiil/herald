<script lang="ts">
	import type { Autosave, SaveStatus } from "#lib/autosave.svelte.ts";

	/** Whether the Studio's draft and title are saved, as a quiet word beside the title; a failed save says why, and tries again when clicked. */
	let { saver }: { saver: Pick<Autosave<never>, "status" | "error" | "flush"> } = $props();

	/** How each state reads (idle: nothing typed yet, so nothing to say). Waiting for typing to pause counts as saving. */
	const LABELS: Record<Exclude<SaveStatus, "idle">, string> = { waiting: "Saving…", saving: "Saving…", saved: "Saved", failed: "Couldn't save" };
</script>

<!-- One live region for every state, so a failed save is announced as well as shown. -->
<span class="shrink-0" role="status" aria-live="polite">
	{#if saver.status === "failed"}
		<button
			type="button"
			class="h-7 rounded-md px-2 text-xs text-destructive hover:bg-destructive/10"
			aria-label={`Couldn't save${saver.error ? `: ${saver.error}` : ""}. Try again`}
			title={`${saver.error ?? "It didn't save."} Click to try again.`}
			onclick={() => void saver.flush()}
		>
			{LABELS.failed}
		</button>
	{:else if saver.status !== "idle"}
		<span class="px-1 text-xs whitespace-nowrap text-faint" title="The draft and title save as you type">{LABELS[saver.status]}</span>
	{/if}
</span>
