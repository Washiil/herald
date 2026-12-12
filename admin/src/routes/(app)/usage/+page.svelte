<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import CalendarDays from "@lucide/svelte/icons/calendar-days";
	import { createQuery } from "@tanstack/svelte-query";
	import type { AnyColumn } from "#lib/columns.ts";
	import type { ModelSpend, UsageResponse } from "$api";
	import { sortable } from "#lib/columns.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import EmptyState from "#lib/components/empty-state.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Panel from "#lib/components/panel.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import SpendBars from "#lib/components/spend-bars.svelte";
	import SpendChart from "#lib/components/spend-chart.svelte";
	import StatCard from "#lib/components/stat-card.svelte";
	import StatRow from "#lib/components/stat-row.svelte";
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
	/** The all-time lists under the charts: what each shows, and its rows from the usage. */
	const LISTS: { title: string; meta: string; none: string; rows: (u: UsageResponse) => { key: string; href: string; id: string; text: string; cost: number; sub: string | null }[] }[] = [
		{
			title: "Priciest decrees",
			meta: "all time: their turns and ctx.ai calls",
			none: "No decree has cost anything yet.",
			rows: (u) => u.topCommands.map((c) => ({ key: `d${c.id}`, href: `/decrees/${c.id}`, id: `#${c.id}`, text: c.text, cost: c.cost, sub: null })),
		},
		{
			title: "Priciest tasks",
			meta: "all time: their ctx.ai calls",
			none: "No task has called Claude yet.",
			rows: (u) => u.topTasks.map((t) => ({ key: `t${t.id}`, href: `/tasks/${t.id}`, id: t.id, text: t.description, cost: t.cost, sub: `${count(t.calls)} calls` })),
		},
	];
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
	</div>
{/if}

{#if problem}
	<!-- No range yet: nothing is loading, so a prompt rather than skeletons. -->
	<div role="status"><EmptyState icon={CalendarDays} title="Choose the days">{problem}</EmptyState></div>
{:else if usage.isError && !u}
	<LoadError what="usage" error={usage.error} retry={usage.refetch} />
{:else}
	<div class="grid gap-6">
		<StatRow label="Totals">
			<StatCard label="Spend" value={u && usd(total ?? 0)}>
				{#snippet hint()}Estimated from token counts{/snippet}
			</StatCard>
			<StatCard label="Per day" value={u && usd(dayCount ? (total ?? 0) / dayCount : 0)}>
				{#snippet hint()}Averaged over {dayCount} day{dayCount === 1 ? "" : "s"}{/snippet}
			</StatCard>
			<StatCard label="Claude calls" value={u && count(calls ?? 0)}>
				{#snippet hint()}{u && calls ? `${usd((total ?? 0) / calls)} a call on average` : "None"}{/snippet}
			</StatCard>
			<StatCard label="Top spender" value={u && (top ? (top.name ?? top.userId) : "Nobody")}>
				{#snippet hint()}{top ? `${usd(top.cost)}, ${Math.round((top.cost / (total || 1)) * 100)}% of it` : "No spend"}{/snippet}
			</StatCard>
		</StatRow>

		<Panel title="Spend per day" meta="by what called Claude">
			<div class="p-4">{#if u}<SpendChart days={u.byDay} range={daysIn(u.from, u.to)} />{:else}<Skeleton class="h-60 w-full" />{/if}</div>
		</Panel>

		<!-- Each as tall as its own content: a long list of people doesn't stretch the models beside it. -->
		<div class="grid gap-3 lg:grid-cols-2 lg:items-start">
			<Panel title="By model">
				{#if u}<div class="p-4"><SpendBars label="Spend by model" rows={u.byModel.map((m) => ({ label: modelName(m.model), cost: m.cost }))} /></div>{/if}
				<DataTable label="spend by model" data={u?.byModel} columns={modelColumns} sorting={[{ id: "cost", desc: true }]} flush />
			</Panel>
			<Panel title="By person" meta="their decrees and tasks' ctx.ai; the rest is the monarch's">
				{#if u}<div class="p-4"><SpendBars label="Spend by person" rows={u.byUser.map((x) => ({ label: x.name ?? x.userId, cost: x.cost }))} /></div>{/if}
				<DataTable label="spend by person" data={u?.byUser} columns={userColumns} href={(x) => `/users/${x.userId}`} sorting={[{ id: "cost", desc: true }]} flush />
			</Panel>
		</div>

		<div class="grid gap-3 lg:grid-cols-2">
			{#each LISTS as list (list.title)}
				<Panel title={list.title} meta={list.meta}>
					{#if !u}
						<div class="p-4"><Skeleton class="h-40 w-full" /></div>
					{:else}
						<ol class="divide-y">
							{#each list.rows(u) as row, i (row.key)}
								<li>
									<a href={scopedPath(row.href)} class="flex items-start gap-3 px-4 py-2.5 transition-colors hover:bg-muted/50">
										<span class="w-4 shrink-0 text-right text-xs leading-5 text-faint tabular-nums">{i + 1}</span>
										<span class="shrink-0 font-mono text-xs leading-5 text-muted-foreground">{row.id}</span>
										<span class="line-clamp-2 min-w-0 flex-1 wrap-anywhere" title={row.text}>{row.text}</span>
										<span class="shrink-0 text-right tabular-nums">{usd(row.cost)}{#if row.sub}<br /><span class="text-xs text-muted-foreground">{row.sub}</span>{/if}</span>
									</a>
								</li>
							{:else}
								<li class="px-4 py-8 text-center text-muted-foreground">{list.none}</li>
							{/each}
						</ol>
					{/if}
				</Panel>
			{/each}
		</div>
	</div>
{/if}
