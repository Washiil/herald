<script lang="ts">
	import Activity from "@lucide/svelte/icons/activity";
	import CircleAlert from "@lucide/svelte/icons/circle-alert";
	import MessageSquareShare from "@lucide/svelte/icons/message-square-share";
	import X from "@lucide/svelte/icons/x";
	import type { TaskDetail } from "$api";
	import { taskState } from "#lib/badges.ts";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import TaskActions from "#lib/components/task-actions.svelte";
	import TaskDetails from "#lib/components/task-details.svelte";
	import { Alert, AlertDescription, AlertTitle } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { clock } from "#lib/format.ts";
	import type { DeployOutcome } from "#lib/studio/deploy.ts";
	import type { TaskFeed } from "#lib/studio/feed.svelte.ts";
	import { type FeedError, failurePrompt } from "#lib/studio/run.ts";

	/**
	 * The task the Studio is working on, as it runs in Herald: how the last start or update went, then (once there's a task)
	 * its status with Restart and Cancel, its errors, its latest runs and log lines as they happen, and its task.state.
	 * Each error can go to the chat as a prompt (`onsend`). `failed` says why the linked task couldn't be loaded.
	 */
	let {
		linked,
		task,
		failed,
		feed,
		outcome,
		ondismiss,
		onsend,
	}: {
		linked: boolean;
		task: TaskDetail | undefined;
		failed?: string;
		feed: TaskFeed | null;
		outcome: DeployOutcome | null;
		ondismiss: () => void;
		onsend: (prompt: string) => void;
	} = $props();

	/** What the pane says when it has no task to show. */
	const EMPTY = {
		unstarted: { icon: Activity, heading: "Not running yet", text: "Once the task is started, its runs, errors and log lines show up here as they happen." },
		failed: { icon: CircleAlert, heading: "Couldn't load the task" },
	};
	const empty = $derived(failed === undefined ? EMPTY.unstarted : { ...EMPTY.failed, text: failed });
	const OUTCOME_TONE = { success: "border-emerald-500/30", info: "", warning: "border-amber-500/40", danger: "border-red-500/40" } as const;

	const send = (error: FeedError) => onsend(failurePrompt(error, feed?.logs ?? []));
	/** The task's errors, newest first: those seen live, and its last one if the stream didn't bring it. */
	const errors = $derived.by(() => {
		const seen = [...(feed?.errors ?? [])].reverse();
		const last = task?.last_error;
		return last && !seen.some((e) => e.text === last) ? [...seen, { at: task?.last_run_at ?? task?.created_at ?? 0, text: last }] : seen;
	});
</script>

{#snippet sendButton(error: FeedError)}
	<Button size="xs" variant="ghost" class="shrink-0" onclick={() => send(error)} title="Ask Claude about this in the chat"><MessageSquareShare /> Send to chat</Button>
{/snippet}

<!-- One column no wider than the pane: long errors and log lines wrap or truncate inside it. -->
<div class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-4 overflow-y-auto p-4">
	{#if outcome}
		<Alert class={OUTCOME_TONE[outcome.tone]}>
			<AlertTitle class="pr-6">{outcome.title}</AlertTitle>
			{#if outcome.detail}<AlertDescription><pre class="max-h-40 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere">{outcome.detail}</pre></AlertDescription>{/if}
			{#if outcome.error}
				{@const error = outcome.error}
				<div class="mt-1">{@render sendButton({ at: Date.now(), text: error })}</div>
			{/if}
			<Button size="icon-xs" variant="ghost" class="absolute top-2 right-2" onclick={ondismiss} aria-label="Dismiss"><X /></Button>
		</Alert>
	{/if}

	{#if task}
		<div class="flex flex-wrap items-center gap-2 text-sm">
			<StatusBadge kind="taskState" status={taskState(task)} />
			<a class="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline" href={`/tasks/${task.id}`}>Task {task.id}</a>
			<span class="ml-auto"><TaskActions {task} /></span>
		</div>
		<TaskDetails {task} />

		{#if errors.length}
			<section class="flex min-w-0 flex-col gap-2" aria-label="Errors">
				<h3 class="text-xs font-medium text-muted-foreground">Errors</h3>
				{#each errors as error, i (i)}
					<div class="grid gap-1 rounded-lg border border-red-500/25 bg-red-500/5 p-2.5">
						<div class="flex items-center gap-2">
							<span class="text-xs text-muted-foreground tabular-nums">{clock(error.at)}</span>
							<span class="ml-auto">{@render sendButton(error)}</span>
						</div>
						<pre class="max-h-32 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere text-red-700 dark:text-red-300">{error.text}</pre>
					</div>
				{/each}
			</section>
		{/if}

		<section class="flex min-w-0 flex-col gap-1.5" aria-label="Latest runs">
			<h3 class="text-xs font-medium text-muted-foreground">Latest runs</h3>
			{#each [...(feed?.runs ?? [])].reverse() as run, i (i)}
				<div class="flex items-center gap-2 text-xs">
					<span class={["size-1.5 shrink-0 rounded-full", run.ok ? "bg-emerald-500" : "bg-red-500"]}></span>
					<span class="text-muted-foreground tabular-nums">{clock(run.at)}</span>
					<span class="whitespace-nowrap tabular-nums">{run.ms} ms</span>
					{#if run.error}<span class="min-w-0 truncate text-red-700 dark:text-red-300" title={run.error}>{run.error}</span>{/if}
				</div>
			{:else}
				<p class="text-xs text-muted-foreground">None since this page opened. They show up here as the task runs.</p>
			{/each}
		</section>

		{#if feed?.logs.length}
			<section class="flex min-w-0 flex-col gap-1.5" aria-label="Log">
				<h3 class="text-xs font-medium text-muted-foreground">Log</h3>
				<div class="grid max-h-48 gap-0.5 overflow-auto rounded-lg bg-muted/50 p-2 font-mono text-[11px]">
					{#each feed.logs as line, i (i)}
						<p class={["wrap-anywhere", line.level === "error" && "text-red-700 dark:text-red-300", line.level === "warn" && "text-amber-700 dark:text-amber-300"]}>
							<span class="text-muted-foreground">{clock(line.at)}</span> {line.text}
						</p>
					{/each}
				</div>
			</section>
		{/if}

		<section class="flex min-w-0 flex-col gap-1.5" aria-label="task.state">
			<h3 class="text-xs font-medium text-muted-foreground">task.state</h3>
			<pre class="max-h-48 overflow-auto rounded-lg bg-muted/50 p-2 font-mono text-[11px] whitespace-pre-wrap wrap-anywhere">{JSON.stringify(task.state, null, 2)}</pre>
		</section>
	{:else if linked && failed === undefined}
		<Skeleton class="h-40 w-full" />
	{:else}
		<div class="flex flex-1 flex-col items-center justify-center gap-3 py-10 text-center">
			<span class="flex size-10 items-center justify-center rounded-2xl bg-muted text-muted-foreground"><empty.icon class="size-5" /></span>
			<div class="grid max-w-xs gap-1">
				<p class="font-medium">{empty.heading}</p>
				<p class="text-sm text-muted-foreground">{empty.text}</p>
			</div>
		</div>
	{/if}
</div>
