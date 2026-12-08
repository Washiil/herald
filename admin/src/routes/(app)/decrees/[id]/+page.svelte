<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import { taskColumns } from "#lib/columns.ts";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusBadge from "#lib/components/status-badge.svelte";
	import TriagePanel from "#lib/components/triage-panel.svelte";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";

	const decree = createQuery(() => queries.decree(Number(page.params.id)));
	const d = $derived(decree.data);
</script>

{#if decree.isError}
	<p class="text-sm text-destructive" role="alert">{decree.error.message}</p>
{:else if !d}
	<Skeleton class="h-40 w-full" />
{:else}
	<div class="grid gap-4">
		<header class="grid gap-2">
			<h2 class="flex flex-wrap items-center gap-2 text-xl font-semibold">Decree #{d.id} <StatusBadge kind="decree" status={d.status} /></h2>
			<p class="text-sm text-muted-foreground">
				Given by <UserCell id={d.user_id} /> · <RelativeTime at={d.at} /> · cost {usd(d.cost)}
			</p>
			<blockquote class="border-l-2 pl-3 text-base">{d.text}</blockquote>
			{#if d.outcome}<p class={["text-sm", d.status === "error" && "text-destructive"]}>{d.outcome}</p>{/if}
		</header>

		{#if d.status === "error"}
			<MonarchOnly>
				<Card.Root>
					<Card.Header><Card.Title>Why did this fail?</Card.Title></Card.Header>
					<Card.Content class="grid gap-3">
						<TriagePanel subject={{ commandId: d.id }} label="Ask Claude" />
						{#if d.tasks.length}
							<p class="text-sm">
								Fix the tasks it started in the editor:
								{#each d.tasks as task, i (task.id)}{i ? ", " : ""}<a class="underline" href={`/tasks/${task.id}`}>{task.id}</a>{/each}
							</p>
						{/if}
					</Card.Content>
				</Card.Root>
			</MonarchOnly>
		{/if}

		<Card.Root>
			<Card.Header><Card.Title>Code it ran</Card.Title></Card.Header>
			<Card.Content class="grid gap-4">
				{#each d.code as entry, i (i)}
					<section class="grid gap-1">
						<h3 class="text-sm font-medium">{i + 1}. {entry.tool}: {entry.description}</h3>
						<CodeEditor value={entry.code} readonly height={`${Math.min(entry.code.split("\n").length, 30) * 19 + 12}px`} label={`Snippet ${i + 1}: ${entry.description}`} />
					</section>
				{:else}
					<p class="text-sm text-muted-foreground">It ran no code.</p>
				{/each}
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header><Card.Title>Tasks it started</Card.Title></Card.Header>
			<Card.Content><DataTable label="tasks it started" data={d.tasks} columns={taskColumns()} empty="None." /></Card.Content>
		</Card.Root>

		{#if d.message}
			<Card.Root>
				<Card.Header><Card.Title>The message that gave it</Card.Title></Card.Header>
				<Card.Content class="grid gap-1 text-sm">
					<p><UserCell id={d.message.user_id} name={d.message.user_name} /> · {d.message.is_dm ? "DM" : `#${d.message.channel_id}`} · <RelativeTime at={d.message.at} /></p>
					<p>“{d.message.text}”</p>
				</Card.Content>
			</Card.Root>
		{/if}
	</div>
{/if}
