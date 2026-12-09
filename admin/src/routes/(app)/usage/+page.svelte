<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { ModelSpend, UsageResponse } from "$api";
	import { sortable } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import SpendBars from "#lib/components/spend-bars.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { count, usd } from "#lib/format.ts";
	import { queries, type UsageRange } from "#lib/queries.ts";
	import { rangeProblem } from "#lib/range.ts";
	import { daysIn } from "#lib/days.ts";

	const PRESETS = [7, 30, 90];
	/** A preset, or null while two days are picked. Herald works out the times, in its own time zone. */
	let days = $state<number | null>(30);
	let from = $state("");
	let to = $state("");
	const problem = $derived(days === null ? rangeProblem(from, to) : null);
	const range = $derived<UsageRange>(days === null ? { from, to } : { days });
	const usage = createQuery(() => ({ ...queries.usage(range), enabled: problem === null }));
	const u = $derived(usage.data);
	const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

	function preset(n: number) {
		days = n;
		from = to = "";
	}

	type UserRow = UsageResponse["byUser"][number];
	const modelColumns: AnyColumn<ModelSpend>[] = [
		{ accessorKey: "model", header: "Model" },
		{ accessorKey: "calls", header: sortable("Calls"), cell: ({ row }) => count(row.original.calls) },
		{ accessorKey: "cost", header: sortable("Spend"), cell: ({ row }) => usd(row.original.cost) },
	];
	const userColumns: AnyColumn<UserRow>[] = [
		{ accessorKey: "name", header: "User", cell: ({ row }) => renderComponent(UserCell, { id: row.original.userId, name: row.original.name }) },
		{ accessorKey: "calls", header: sortable("Calls"), cell: ({ row }) => count(row.original.calls) },
		{ accessorKey: "cost", header: sortable("Spend"), cell: ({ row }) => usd(row.original.cost) },
	];
	const total = $derived(u?.byDay.reduce((sum, d) => sum + d.cost, 0));
</script>

<div class="grid gap-4">
	<div class="flex flex-wrap items-end gap-3">
		{#each PRESETS as n (n)}
			<Button size="sm" variant={days === n ? "secondary" : "outline"} aria-pressed={days === n} onclick={() => preset(n)}>Last {n} days</Button>
		{/each}
		<div class="grid gap-1">
			<Label for="from">First day</Label>
			<Input id="from" type="date" class="w-40" bind:value={from} max={to || undefined} oninput={() => (days = null)} />
		</div>
		<div class="grid gap-1">
			<Label for="to">Last day</Label>
			<Input id="to" type="date" class="w-40" bind:value={to} min={from || undefined} oninput={() => (days = null)} />
		</div>
		<p class="ml-auto text-sm text-muted-foreground">
			{#if u && !problem}{day(u.from)} – {day(u.to - 1)}: {usd(total ?? 0)}{/if}
		</p>
	</div>
	{#if problem}<p class="text-sm text-muted-foreground" role="status">{problem}</p>{/if}

	{#if usage.isError}<p class="text-sm text-destructive" role="alert">Couldn't load usage: {usage.error.message}</p>{/if}

	<Card.Root>
		<Card.Header><Card.Title>Spend by day</Card.Title><Card.Description>By source, estimated from token counts</Card.Description></Card.Header>
		<Card.Content>{#if u}<SpendChart days={u.byDay} range={daysIn(u.from, u.to)} />{:else}<Skeleton class="h-60 w-full" />{/if}</Card.Content>
	</Card.Root>

	<div class="grid gap-4 lg:grid-cols-2">
		<Card.Root>
			<Card.Header><Card.Title>By model</Card.Title></Card.Header>
			<Card.Content class="grid gap-4">
				{#if u}<SpendBars label="Spend by model" rows={u.byModel.map((m) => ({ label: m.model, cost: m.cost }))} />{/if}
				<DataTable label="spend by model" data={u?.byModel} columns={modelColumns} sorting={[{ id: "cost", desc: true }]} />
			</Card.Content>
		</Card.Root>
		<Card.Root>
			<Card.Header><Card.Title>By user</Card.Title><Card.Description>Their decrees and their tasks' ctx.ai calls</Card.Description></Card.Header>
			<Card.Content class="grid gap-4">
				{#if u}<SpendBars label="Spend by user" rows={u.byUser.map((x) => ({ label: x.name ?? x.userId, cost: x.cost }))} />{/if}
				<DataTable label="spend by user" data={u?.byUser} columns={userColumns} sorting={[{ id: "cost", desc: true }]} />
			</Card.Content>
		</Card.Root>
	</div>

	<div class="grid gap-4 lg:grid-cols-2">
		<Card.Root>
			<Card.Header><Card.Title>Priciest decrees</Card.Title><Card.Description>All time</Card.Description></Card.Header>
			<Card.Content>
				<ol class="grid gap-1 text-sm">
					{#each u?.topCommands ?? [] as c (c.id)}
						<li class="flex items-start gap-2">
							<span class="shrink-0"><EntityLink kind="decree" id={c.id} /></span>
							<span class="line-clamp-3 min-w-0 flex-1 wrap-anywhere" title={c.text}>{c.text}</span>
							<span class="shrink-0 tabular-nums">{usd(c.cost)}</span>
						</li>
					{:else}
						<li class="text-muted-foreground">{u ? "No decrees have cost anything yet." : "Loading…"}</li>
					{/each}
				</ol>
			</Card.Content>
		</Card.Root>
		<Card.Root>
			<Card.Header><Card.Title>Priciest tasks</Card.Title><Card.Description>All time, their ctx.ai calls</Card.Description></Card.Header>
			<Card.Content>
				<ol class="grid gap-1 text-sm">
					{#each u?.topTasks ?? [] as t (t.id)}
						<li class="flex items-start gap-2">
							<span class="shrink-0"><EntityLink kind="task" id={t.id} /></span>
							<span class="line-clamp-3 min-w-0 flex-1 wrap-anywhere" title={t.description}>{t.description}</span>
							<span class="shrink-0 text-right tabular-nums">{usd(t.cost)}<br /><span class="text-muted-foreground">{count(t.calls)} calls</span></span>
						</li>
					{:else}
						<li class="text-muted-foreground">{u ? "No task has called Claude yet." : "Loading…"}</li>
					{/each}
				</ol>
			</Card.Content>
		</Card.Root>
	</div>
</div>
