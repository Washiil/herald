<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { untrack } from "svelte";
	import type { TaskEditRequest, TaskEditResponse } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import CodeWorkbench from "#lib/components/code-workbench.svelte";
	import CopilotPanel from "#lib/components/copilot-panel.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import Save from "@lucide/svelte/icons/save";
	import PageHeader from "#lib/components/page-header.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import { BADGES, TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import TaskActions from "#lib/components/task-actions.svelte";
	import TriagePanel from "#lib/components/triage-panel.svelte";
	import { Alert, AlertDescription, AlertTitle } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { queries } from "#lib/queries.ts";
	import { sameJson, stateChanges } from "#lib/state.ts";

	/** Built afresh for each task (the page keys it), so nothing carries over from one to the next. */
	let { id }: { id: string } = $props();
	const task = createQuery(() => queries.task(id));
	const t = $derived(task.data);
	const doing = $derived(t ? taskState(t) : "running");
	const TASK_STATE_LOOK = BADGES.taskState;
	nameDetail(() => (t ? `Task ${t.id}` : null));
	const editing = new CodeEditing(() => task.data?.code);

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
	<p class="text-sm text-destructive" role="alert">{task.error.message}</p>
{:else if !t}
	<Skeleton class="h-96 w-full" />
{:else}
	<PageHeader title={t.description} description={null}>
		{#snippet meta()}
			<StatusBadge kind="taskState" status={doing} title={TASK_STATE_HINT[doing]} />
			<span class="w-full text-sm text-muted-foreground">
				<span>Task <span class="font-mono">{t.id}</span></span>
				<span>· owned by {t.owner.name ?? t.owner.id}</span>
				{#if t.command_id !== null}<span>· from decree <EntityLink kind="decree" id={t.command_id} /></span>{/if}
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

	<CodeWorkbench {editing} thing="task" onsave={saveCode}>
		{#snippet toolbar()}
			<Button disabled={!editing.dirty || save.isPending || t.status !== "active"} onclick={saveCode} title="Swap the new code in live (Ctrl+S)">
				<Save />{save.isPending ? "Saving…" : "Save"}
			</Button>
			<TaskActions task={t} labelled />
		{/snippet}
		{#snippet side()}
			<Tabs.Root bind:value={tab}>
				<Tabs.List>
					<Tabs.Trigger value="details">Details</Tabs.Trigger>
					<Tabs.Trigger value="state">State</Tabs.Trigger>
					<MonarchOnly>
						<Tabs.Trigger value="copilot">Copilot</Tabs.Trigger>
						<Tabs.Trigger value="triage">Triage</Tabs.Trigger>
					</MonarchOnly>
				</Tabs.List>
				<Tabs.Content value="details" class="pt-3">
					<div class="grid gap-4">
						<div class="grid grid-cols-3 gap-2">
							{#each [{ label: "Runs", value: String(t.runs) }, { label: "Failing", value: t.failures ? `${t.failures}× in a row` : "no", bad: !!t.failures }, { label: "State", value: TASK_STATE_LOOK[doing].label, bad: doing === "failing" || doing === "error" }] as stat (stat.label)}
								<div class="grid gap-0.5 rounded-lg bg-muted/50 px-3 py-2">
									<span class="text-xs text-muted-foreground">{stat.label}</span>
									<span class={["font-medium tabular-nums", stat.bad && "text-red-600 dark:text-red-400"]}>{stat.value}</span>
								</div>
							{/each}
						</div>
						<p class="text-xs text-muted-foreground">{TASK_STATE_HINT[doing]}</p>
						<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
							<dt class="text-muted-foreground">Owner</dt>
							<dd><UserCell {...t.owner} /></dd>
							<dt class="text-muted-foreground">Last run</dt>
							<dd><RelativeTime at={t.last_run_at} /></dd>
							<dt class="text-muted-foreground">Created</dt>
							<dd><RelativeTime at={t.created_at} />{#if t.command_id !== null}, by decree <EntityLink kind="decree" id={t.command_id} />{/if}</dd>
							{#if t.ended_at}
								<dt class="text-muted-foreground">Ended</dt>
								<dd><RelativeTime at={t.ended_at} /></dd>
							{/if}
						</dl>
						{#if t.last_error}
							<div class="grid gap-1 rounded-lg border border-red-500/25 bg-red-500/5 p-3">
								<span class="text-xs font-medium text-red-700 dark:text-red-300">Last error</span>
								<pre class="text-xs whitespace-pre-wrap text-red-700 dark:text-red-300">{t.last_error}</pre>
							</div>
						{/if}
					</div>
				</Tabs.Content>
				<Tabs.Content value="state" class="grid gap-2 pt-3">
					<MonarchOnly>
						<p class="text-xs text-muted-foreground">
							Saving sets the keys you changed and reruns the setup; the task's other keys keep their values. Keys can't be removed from here.
						</p>
					</MonarchOnly>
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
					<MonarchOnly>
						<Button class="justify-self-start" disabled={save.isPending || t.status !== "active"} onclick={saveState}>Save state</Button>
					</MonarchOnly>
				</Tabs.Content>
				<MonarchOnly>
					<Tabs.Content value="copilot" class="pt-3">
						<CopilotPanel kind="task" id={t.id} code={editing.draft} bind:instruction onuse={(code) => (editing.draft = code)} />
					</Tabs.Content>
					<Tabs.Content value="triage" class="pt-3">
						<TriagePanel subject={{ taskId: t.id }} oninstruction={handToCopilot} />
					</Tabs.Content>
				</MonarchOnly>
			</Tabs.Root>
		{/snippet}
	</CodeWorkbench>
{/if}
