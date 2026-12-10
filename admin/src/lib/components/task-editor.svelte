<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { untrack } from "svelte";
	import type { TaskEditRequest, TaskEditResponse } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import CodeWorkbench from "#lib/components/code-workbench.svelte";
	import CopilotPanel from "#lib/components/copilot-panel.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import CodeXml from "@lucide/svelte/icons/code-xml";
	import Save from "@lucide/svelte/icons/save";
	import PageHeader from "#lib/components/page-header.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import TaskActions from "#lib/components/task-actions.svelte";
	import TaskDetails from "#lib/components/task-details.svelte";
	import TriagePanel from "#lib/components/triage-panel.svelte";
	import { Alert, AlertDescription, AlertTitle } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { sameJson, stateChanges } from "#lib/state.ts";

	/** Built afresh for each task (the page keys it), so nothing carries over from one to the next. */
	let { id }: { id: string } = $props();
	const task = createQuery(() => queries.task(id));
	const t = $derived(task.data);
	const doing = $derived(t ? taskState(t) : "running");
	nameDetail(() => (t ? `Task ${t.id}` : null));
	// Its owner's or the monarch's to change; to anyone else in the court, to read (and to ask Claude about).
	const editing = new CodeEditing(() => task.data?.code, { editable: () => !!task.data && session.mayChange(task.data) });

	let tab = $state("details");
	let instruction = $state("");
	/** The output of the last save whose setup failed, kept in view until dismissed. */
	let rolledBack = $state<string | null>(null);

	const save = action({
		run: (body: TaskEditRequest) => api.send<TaskEditResponse>("PUT", `/api/tasks/${id}`, body),
		affects: ["tasks"],
		done: (r, body) => {
			rolledBack = r.rolledBack ? r.result : null;
			if (r.rolledBack) return { text: "The new setup failed, so the task went back to its previous code and state.", tone: "warning" };
			if (body.code !== undefined) editing.saved(body.code);
			if (r.applied === "saved") return { text: "Saved — it applies on the next start (the task isn't running now).", tone: "info" };
			if (!r.running) return "Saved; the setup ran and finished the task.";
			return body.code === undefined ? "State saved; the task reran with it." : "Saved; the task runs the new code.";
		},
		failed: (err) => editing.showRefusal(err),
	});

	function saveCode() {
		if (editing.dirty && !save.isPending) save.mutate({ code: editing.draft });
	}

	// task.state, edited as JSON in its own tab. Only the keys changed from what the tab loaded are sent,
	// so the task's own progress on the others isn't rolled back.
	let loaded = $state<Record<string, unknown> | null>(null);
	let stateDraft = $state("");
	let stateError = $state("");
	/** After saving state, wait for the task's refetched state before loading it again. */
	let reloadAfter = $state(0);
	$effect(() => {
		if (t && loaded === null && task.dataUpdatedAt > reloadAfter) untrack(reloadState);
	});
	/** Whether the task's state moved on (it ran) since the tab loaded it. */
	const stateMoved = $derived(t !== undefined && loaded !== null && !sameJson(t.state, loaded));

	function reloadState() {
		loaded = (t?.state ?? {}) as Record<string, unknown>;
		stateDraft = JSON.stringify(loaded, null, 2);
		stateError = "";
	}

	function saveState() {
		stateError = "";
		let parsed: unknown;
		try {
			parsed = JSON.parse(stateDraft);
		} catch (err) {
			stateError = `That isn't JSON: ${(err as Error).message}`;
			return;
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			stateError = "task.state must be a JSON object ({ … }).";
			return;
		}
		const changes = stateChanges(loaded ?? {}, parsed as Record<string, unknown>);
		if (!Object.keys(changes).length) {
			stateError = "Nothing changed.";
			return;
		}
		save.mutate(
			{ state: changes },
			{
				onSuccess: () => {
					reloadAfter = task.dataUpdatedAt;
					loaded = null;
				},
			},
		);
	}

	function handToCopilot(text: string) {
		instruction = text;
		tab = "copilot";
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
				<span>· owned by <a class="hover:underline" href={`/users/${t.owner.id}`}>{t.owner.name ?? t.owner.id}</a></span>
				{#if t.command_id !== null}<span>· from decree <EntityLink kind="decree" id={t.command_id} /></span>{/if}
				{#if t.written_by_task}
					<span title="It may never issue decrees, whoever changes its code later, so decrees can't set off decrees.">
						· <span class="font-medium text-foreground">can't issue decrees</span>: a decree task <EntityLink kind="task" id={t.written_by_task} /> issued wrote its code
					</span>
				{/if}
			</span>
		{/snippet}
	</PageHeader>

	{#if rolledBack}
		<Alert class="mb-3">
			<AlertTitle>The new setup failed; the previous code is still in place</AlertTitle>
			<AlertDescription><pre class="max-h-48 overflow-auto whitespace-pre-wrap text-xs">{rolledBack}</pre></AlertDescription>
			<Button size="sm" variant="ghost" class="mt-2" onclick={() => (rolledBack = null)}>Dismiss</Button>
		</Alert>
	{/if}

	<CodeWorkbench {editing} onsave={saveCode}>
		{#snippet toolbar()}
			<Button disabled={!editing.dirty || save.isPending || t.status !== "active"} onclick={saveCode} title="Swap the new code in live (Ctrl+S)">
				<Save />{save.isPending ? "Saving…" : "Save"}
			</Button>
			<TaskActions task={t} labelled />
			<Button variant="outline" href={`/studio?task=${t.id}`} title="Work on it with Claude, turn by turn"><CodeXml /> Open in Studio</Button>
		{/snippet}
		{#snippet side()}
			<Tabs.Root bind:value={tab}>
				<Tabs.List>
					<Tabs.Trigger value="details">Details</Tabs.Trigger>
					<Tabs.Trigger value="state">State</Tabs.Trigger>
					<Tabs.Trigger value="copilot">Copilot</Tabs.Trigger>
					<Tabs.Trigger value="triage">Triage</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="details" class="pt-3">
					<TaskDetails task={t} />
				</Tabs.Content>
				<Tabs.Content value="state" class="grid gap-2 pt-3">
					{#if !editing.readOnly}
						<p class="text-xs text-muted-foreground">
							Saving sets the keys you changed and reruns the setup; the task's other keys keep their values. Keys can't be removed from here.
						</p>
					{/if}
					{#if stateMoved}
						<Alert>
							<AlertDescription class="flex flex-wrap items-center gap-2">
								The state has changed since you opened this tab.
								<Button size="sm" variant="outline" onclick={reloadState}>Reload</Button>
							</AlertDescription>
						</Alert>
					{/if}
					<CodeEditor bind:value={stateDraft} language="json" readonly={editing.readOnly} height="20rem" label="task.state as JSON" />
					{#if stateError}<p class="text-sm text-destructive" role="alert">{stateError}</p>{/if}
					{#if !editing.readOnly}
						<Button class="justify-self-start" disabled={save.isPending || t.status !== "active"} onclick={saveState}>Save state</Button>
					{/if}
				</Tabs.Content>
				<!-- Claude explains anyone's task, and diagnoses anyone's failure; it proposes changes only to whoever may make them. -->
				<Tabs.Content value="copilot" class="pt-3">
					<CopilotPanel taskId={t.id} code={editing.draft} bind:instruction propose={!editing.readOnly} onuse={(code) => (editing.draft = code)} />
				</Tabs.Content>
				<Tabs.Content value="triage" class="pt-3">
					<TriagePanel subject={{ taskId: t.id }} oninstruction={editing.readOnly ? undefined : handToCopilot} />
				</Tabs.Content>
			</Tabs.Root>
		{/snippet}
	</CodeWorkbench>
{/if}
