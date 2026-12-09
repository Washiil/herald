<script lang="ts">
	import CalendarDays from "@lucide/svelte/icons/calendar-days";
	import CircleDollarSign from "@lucide/svelte/icons/circle-dollar-sign";
	import Crown from "@lucide/svelte/icons/crown";
	import Zap from "@lucide/svelte/icons/zap";
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { ModelSpend, UsageResponse } from "$api";
	import { sortable } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import SpendBars from "#lib/components/spend-bars.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import StatCard from "#lib/components/stat-card.svelte";
	import * as Card from "#lib/components/ui/card/index.js";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { daysIn } from "#lib/days.ts";
	import { count, modelName, usd } from "#lib/format.ts";
	import { queries, type UsageRange } from "#lib/queries.ts";
	import { rangeProblem } from "#lib/range.ts";

	const PRESETS = [
		{ value: 7, label: "7 days" },
		{ value: 30, label: "30 days" },
		{ value: 90, label: "90 days" },
		{ value: 0, label: "Custom" },
	] as const;
	/** A preset's number of days, or 0 for two days picked. Herald works out the times, in its own time zone. */
	let days = $state<number>(30);
	let from = $state("");
	let to = $state("");
	const problem = $derived(days === 0 ? rangeProblem(from, to) : null);
	const range = $derived<UsageRange>(days === 0 ? { from, to } : { days });
	const usage = createQuery(() => ({ ...queries.usage(range), enabled: problem === null }));
	const u = $derived(problem ? undefined : usage.data);
	const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

	const total = $derived(u?.byDay.reduce((sum, d) => sum + d.cost, 0));
	const calls = $derived(u?.byDay.reduce((sum, d) => sum + d.calls, 0));
	const dayCount = $derived(u ? daysIn(u.from, u.to).length : 0);
	const top = $derived(u?.byUser.toSorted((a, b) => b.cost - a.cost)[0]);

	type UserRow = UsageResponse["byUser"][number];
	const modelColumns: AnyColumn<ModelSpend>[] = [
		{ id: "model", accessorFn: (m) => modelName(m.model), header: sortable("Model"), cell: ({ row }) => modelName(row.original.model) },
		{ accessorKey: "calls", header: sortable("Calls"), cell: ({ row }) => count(row.original.calls), meta: { numeric: true } },
		{ accessorKey: "output", header: sortable("Tokens out"), cell: ({ row }) => count(row.original.output), meta: { numeric: true, minor: true } },
		{ accessorKey: "cost", header: sortable("Spend"), cell: ({ row }) => usd(row.original.cost), meta: { numeric: true } },
	];
	const userColumns: AnyColumn<UserRow>[] = [
		{ id: "user", accessorFn: (x) => x.name ?? x.userId, header: sortable("Who"), cell: ({ row }) => renderComponent(UserCell, { id: row.original.userId, name: row.original.name, avatar: row.original.avatar }) },
		{ accessorKey: "calls", header: sortable("Calls"), cell: ({ row }) => count(row.original.calls), meta: { numeric: true } },
		{ accessorKey: "cost", header: sortable("Spend"), cell: ({ row }) => usd(row.original.cost), meta: { numeric: true } },
	];
</script>

<PageHeader description={u ? `${day(u.from)} – ${day(u.to - 1)}, in Herald's time zone` : "What Claude cost, by day, model and person."}>
	{#snippet actions()}
		<Segmented label="Range" options={PRESETS} bind:value={days} />
	{/snippet}
</PageHeader>

{#if days === 0}
	<div class="-mt-2 mb-6 flex flex-wrap items-center gap-2 text-sm">
		<CalendarDays class="size-4 text-muted-foreground" />
		<Input type="date" class="h-8 w-40" aria-label="First day" bind:value={from} max={to || undefined} />
		<span class="text-muted-foreground">to</span>
		<Input type="date" class="h-8 w-40" aria-label="Last day" bind:value={to} min={from || undefined} />
		{#if problem}<span class="text-muted-foreground" role="status">{problem}</span>{/if}
	</div>
{/if}

{#if usage.isError}<p class="mb-4 text-sm text-destructive" role="alert">Couldn't load usage: {usage.error.message}</p>{/if}

<div class="grid gap-4 md:gap-6">
	<section class="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Totals">
		<StatCard label="Spend" icon={CircleDollarSign} value={u && usd(total ?? 0)}>
			{#snippet hint()}Estimated from token counts{/snippet}
		</StatCard>
		<StatCard label="Per day" icon={CalendarDays} tone="info" value={u && usd(dayCount ? (total ?? 0) / dayCount : 0)}>
			{#snippet hint()}Averaged over {dayCount} day{dayCount === 1 ? "" : "s"}{/snippet}
		</StatCard>
		<StatCard label="Claude calls" icon={Zap} tone="gold" value={u && count(calls ?? 0)}>
			{#snippet hint()}{u && calls ? `${usd((total ?? 0) / calls)} a call on average` : "None"}{/snippet}
		</StatCard>
		<StatCard label="Top spender" icon={Crown} tone="accent" value={u && (top ? (top.name ?? top.userId) : "Nobody")}>
			{#snippet hint()}{top ? `${usd(top.cost)}, ${Math.round((top.cost / (total || 1)) * 100)}% of it` : "No spend"}{/snippet}
		</StatCard>
	</section>

	<Card.Root>
		<Card.Header><Card.Title>Spend per day</Card.Title><Card.Description>By what called Claude</Card.Description></Card.Header>
		<Card.Content>{#if u}<SpendChart days={u.byDay} range={daysIn(u.from, u.to)} />{:else}<Skeleton class="h-60 w-full" />{/if}</Card.Content>
	</Card.Root>

	<div class="grid gap-4 md:gap-6 lg:grid-cols-2">
		<Card.Root>
			<Card.Header><Card.Title>By model</Card.Title></Card.Header>
			<Card.Content class="grid gap-4">
				{#if u}<SpendBars label="Spend by model" rows={u.byModel.map((m) => ({ label: modelName(m.model), cost: m.cost }))} />{/if}
				<DataTable label="spend by model" data={u?.byModel} columns={modelColumns} sorting={[{ id: "cost", desc: true }]} />
			</Card.Content>
		</Card.Root>
		<Card.Root>
			<Card.Header><Card.Title>By person</Card.Title><Card.Description>Their decrees and their tasks' ctx.ai calls; the rest is the monarch's</Card.Description></Card.Header>
			<Card.Content class="grid gap-4">
				{#if u}<SpendBars label="Spend by person" rows={u.byUser.map((x) => ({ label: x.name ?? x.userId, cost: x.cost }))} />{/if}
				<DataTable label="spend by person" data={u?.byUser} columns={userColumns} href={(x) => `/users/${x.userId}`} sorting={[{ id: "cost", desc: true }]} />
			</Card.Content>
		</Card.Root>
	</div>

	<div class="grid gap-4 md:gap-6 lg:grid-cols-2">
		{#each [{ title: "Priciest decrees", description: "All time: their turns and their ctx.ai calls", rows: u?.topCommands.map((c) => ({ key: `d${c.id}`, href: `/decrees/${c.id}`, id: `#${c.id}`, text: c.text, cost: c.cost, sub: null })) ?? [], none: "No decree has cost anything yet." }, { title: "Priciest tasks", description: "All time: their ctx.ai calls", rows: u?.topTasks.map((t) => ({ key: `t${t.id}`, href: `/tasks/${t.id}`, id: t.id, text: t.description, cost: t.cost, sub: `${count(t.calls)} calls` })) ?? [], none: "No task has called Claude yet." }] as list (list.title)}
			<Card.Root>
				<Card.Header><Card.Title>{list.title}</Card.Title><Card.Description>{list.description}</Card.Description></Card.Header>
				<Card.Content>
					{#if !u}
						<Skeleton class="h-40 w-full" />
					{:else}
						<ol class="grid gap-0.5">
							{#each list.rows as row, i (row.key)}
								<li>
									<a href={row.href} class="-mx-2 flex items-start gap-3 rounded-md px-2 py-1.5 text-sm hover:bg-accent/60">
										<span class="w-4 shrink-0 pt-0.5 text-right text-xs text-muted-foreground tabular-nums">{i + 1}</span>
										<span class="shrink-0 rounded bg-muted px-1.5 font-mono text-xs leading-5">{row.id}</span>
										<span class="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={row.text}>{row.text}</span>
										<span class="shrink-0 text-right tabular-nums">{usd(row.cost)}{#if row.sub}<br /><span class="text-xs text-muted-foreground">{row.sub}</span>{/if}</span>
									</a>
								</li>
							{:else}
								<li class="py-6 text-center text-sm text-muted-foreground">{list.none}</li>
							{/each}
						</ol>
					{/if}
				</Card.Content>
			</Card.Root>
		{/each}
	</div>
</div>
