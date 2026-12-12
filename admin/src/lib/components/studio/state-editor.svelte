<script lang="ts">
	import Pencil from "@lucide/svelte/icons/pencil";
	import { useQueryClient } from "@tanstack/svelte-query";
	import type { TaskDetail, TaskEditResponse } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { sameJson, statePatch } from "#lib/state.ts";

	let { task }: { task: TaskDetail } = $props();
	const client = useQueryClient();
	const editable = $derived(task.status === "active" && !session.viewingAs && session.mayChange(task));
	let open = $state(false);
	let loaded = $state.raw<Record<string, unknown>>({});
	let draft = $state("");
	let error = $state("");
	let loading = $state(false);
	const moved = $derived(open && !sameJson(loaded, task.state));

	async function load() {
		loading = true;
		error = "";
		try {
			const latest = await client.fetchQuery({ ...queries.task(task.id), staleTime: 0 });
			loaded = latest.state as Record<string, unknown>;
			draft = JSON.stringify(loaded, null, 2);
			open = true;
		} catch (err) {
			error = (err as Error).message;
		} finally {
			loading = false;
		}
	}

	const save = action({
		run: (state: Record<string, unknown>) => api.send<TaskEditResponse>("PUT", "/api/tasks/" + task.id, { state }),
		affects: ["tasks"],
		done: (result) => {
			if (result.rolledBack) {
				error = result.result || "Setup failed. Herald restored the previous state.";
				return { text: "Setup failed. The previous state was restored.", tone: "warning" };
			}
			open = false;
			if (result.applied === "saved") return "State saved for the next start.";
			return result.running ? "State saved and setup rerun." : "State saved. The task finished during setup.";
		},
		failed: (err) => (error = err.message),
	});
	const busy = $derived(loading || save.isPending);

	function submit() {
		if (busy || !editable) return;
		error = "";
		const patch = statePatch(loaded, draft);
		if ("error" in patch) error = patch.error;
		else save.mutate(patch.state);
	}
</script>

{#if editable}
	<Button size="xs" variant="ghost" onclick={load} disabled={busy}><Pencil />{loading ? "Loading…" : "Edit state"}</Button>
{/if}
{#if error && !open}<p role="alert" class="text-xs text-destructive">{error}</p>{/if}

<Dialog.Root bind:open onOpenChange={(next) => { if (!next) error = ""; }}>
	<Dialog.Content class="max-h-[90svh] gap-4 overflow-y-auto sm:max-w-2xl" showCloseButton={false}
		onInteractOutside={(event) => event.preventDefault()} onEscapeKeydown={(event) => { if (busy) event.preventDefault(); }}>
		<Dialog.Header>
			<Dialog.Title>Edit live state</Dialog.Title>
			<Dialog.Description>
				Saving sets only changed top-level keys. Keys can’t be removed.
				{task.running ? "Herald reruns the live code and leaves your draft alone." : "Changes apply the next time the task starts."}
			</Dialog.Description>
		</Dialog.Header>
		{#if !editable}
			<p role="alert" class="text-sm text-warning">This task can no longer be edited.</p>
		{:else if moved}
			<div class="flex items-center gap-3 rounded-md border border-warning/40 p-3 text-xs">
				<span class="flex-1">Live state changed. Saving overwrites any keys you edited. Reloading discards your edits.</span>
				<Button size="sm" variant="outline" disabled={busy} onclick={load}>Reload</Button>
			</div>
		{/if}
		<CodeEditor bind:value={draft} language="json" readonly={busy || !editable} onSave={submit} height="min(42svh, 24rem)" label="task.state as JSON" />
		{#if error}<pre class="max-h-28 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere text-destructive" role="alert">{error}</pre>{/if}
		<Dialog.Footer>
			<Button variant="outline" disabled={busy} onclick={() => { open = false; error = ""; }}>Cancel</Button>
			<Button disabled={busy || !editable} onclick={submit}>{save.isPending ? "Saving…" : "Save state"}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
