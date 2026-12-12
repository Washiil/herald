<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import { createQuery } from "@tanstack/svelte-query";
	import type { TaskEditResponse } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import CodeWorkbench from "#lib/components/code-workbench.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import CodeXml from "@lucide/svelte/icons/code-xml";
	import Save from "@lucide/svelte/icons/save";
	import PageHeader from "#lib/components/page-header.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import TaskActions from "#lib/components/task-actions.svelte";
	import TaskDetails from "#lib/components/task-details.svelte";
	import { Alert, AlertDescription, AlertTitle } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";

	/** Built afresh for each task (the page keys it), so nothing carries over from one to the next. */
	let { id }: { id: string } = $props();
	const task = createQuery(() => queries.task(id));
	const t = $derived(task.data);
	const doing = $derived(t ? taskState(t) : "running");
	nameDetail(() => (t ? `Task ${t.id}` : null));
	// Its owner's or the monarch's to change; to anyone else in the court, to read.
	const editing = new CodeEditing(() => task.data?.code, { editable: () => task.data?.status === "active" && session.mayChange(task.data) });

	/** The output of the last save whose setup failed, kept in view until dismissed. */
	let rolledBack = $state<string | null>(null);

	const save = action({
		run: (code: string) => api.send<TaskEditResponse>("PUT", `/api/tasks/${id}`, { code }),
		affects: ["tasks"],
		done: (r, code) => {
			rolledBack = r.rolledBack ? r.result : null;
			if (r.rolledBack) return { text: "The new setup failed, so the task went back to its previous code and state.", tone: "warning" };
			editing.saved(code);
			if (r.applied === "saved") return { text: "Saved — it applies on the next start (the task isn't running now).", tone: "info" };
			if (!r.running) return "Saved; the setup ran and finished the task.";
			return "Saved. The task runs the new code.";
		},
		failed: (err) => editing.showRefusal(err),
	});

	const canSave = $derived(!editing.readOnly && t?.status === "active" && editing.dirty && editing.theirs === null && !save.isPending);
	function saveCode() {
		if (canSave) save.mutate(editing.draft);
	}
</script>

{#if task.isError}
	<LoadError what="this task" error={task.error} retry={task.refetch} />
{:else if !t}
	<Skeleton class="h-96 w-full" />
{:else}
	<PageHeader title={t.description} description={null}>
		{#snippet meta()}
			<StatusBadge kind="taskState" status={doing} title={TASK_STATE_HINT[doing]} />
			<span class="w-full text-sm text-muted-foreground">
				<span>Task <span class="font-mono">{t.id}</span></span>
				<span>· owned by <a class="hover:underline" href={scopedPath(`/users/${t.owner.id}`)}>{t.owner.name ?? t.owner.id}</a></span>
				{#if t.command_id !== null}<span>· from decree <EntityLink kind="decree" id={t.command_id} /></span>{/if}
			</span>
		{/snippet}
		{#snippet actions()}
			{#if session.mayChange(t)}
				<Button variant="outline" href={scopedPath(`/studio?task=${t.id}`)} data-sveltekit-preload-data={false} title="Work on it with Claude, turn by turn"><CodeXml /> Open in Studio</Button>
			{/if}
		{/snippet}
	</PageHeader>
	<TaskDetails task={t} />

	{#if rolledBack}
		<Alert class="mb-3">
			<AlertTitle>The new setup failed; the previous code is still in place</AlertTitle>
			<AlertDescription><pre class="max-h-48 overflow-auto whitespace-pre-wrap text-xs">{rolledBack}</pre></AlertDescription>
			<Button size="sm" variant="ghost" class="mt-2" onclick={() => (rolledBack = null)}>Dismiss</Button>
		</Alert>
	{/if}

	<CodeWorkbench {editing} onsave={saveCode}>
		{#snippet toolbar()}
			<Button disabled={!canSave} onclick={saveCode} title="Swap the new code in live (Ctrl+S)">
				<Save />{save.isPending ? "Saving…" : "Save"}
			</Button>
			<TaskActions task={t} labelled />
		{/snippet}
	</CodeWorkbench>
{/if}
