<script lang="ts">
	import { createInfiniteQuery } from "@tanstack/svelte-query";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import type { CommandStatus } from "$api";
	import { decreeColumns } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import LoadMore from "#lib/components/load-more.svelte";
	import NewRows from "#lib/components/new-rows.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusDot from "#lib/components/status-dot.svelte";
	import { usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";

	const STATUSES = [
		{ value: "all", label: "All" },
		{ value: "ok", label: "Succeeded" },
		{ value: "error", label: "Failed" },
		{ value: "declined", label: "Declined" },
		{ value: "running", label: "Running" },
	] as const;
	type Shown = (typeof STATUSES)[number]["value"];

	/** The status shown is in the address (?status=error), so the overview can link to the failures. */
	const status = $derived((STATUSES.find((s) => s.value === page.url.searchParams.get("status"))?.value ?? "all") as Shown);
	const decrees = createInfiniteQuery(() => queries.decrees(status === "all" ? undefined : (status as CommandStatus)));
	const rows = $derived(decrees.data?.pages.flat());

	function show(next: Shown) {
		void goto(next === "all" ? page.url.pathname : `?status=${next}`, { replace: true });
	}
</script>

<PageHeader />

<div class="grid gap-3">
	<NewRows topic="decrees" filtered={status !== "all"} />
	<DataTable
		label="decrees"
		data={rows}
		error={decrees.error}
		retry={decrees.refetch}
		columns={decreeColumns}
		filterable
		href={(d) => `/decrees/${d.id}`}
		empty={status === "all" ? "No decrees yet." : "No decrees like that."}
	>
		{#snippet toolbar()}<Segmented label="Status" options={STATUSES} value={status} onchange={show} />{/snippet}
		{#snippet footer()}<LoadMore query={decrees} />{/snippet}
		{#snippet card(d)}
			<div class="grid min-w-0 gap-1">
				<span class="line-clamp-2 text-sm wrap-anywhere">{d.text}</span>
				<span class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
					<StatusDot kind="decree" status={d.status} />
					<span class="font-mono">#{d.id}</span>
					<span>· {d.by.name ?? d.by.id}</span>
					{#if d.task_id}<span>via task <EntityLink kind="task" id={d.task_id} /></span>{/if}
					<span>· <RelativeTime at={d.at} precise /></span>
					<span class="tabular-nums">· {usd(d.cost)}</span>
				</span>
			</div>
		{/snippet}
	</DataTable>
</div>
