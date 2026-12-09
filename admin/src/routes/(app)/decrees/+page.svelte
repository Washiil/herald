<script lang="ts">
	import { createInfiniteQuery } from "@tanstack/svelte-query";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import type { CommandStatus } from "$api";
	import { decreeColumns } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import LoadMore from "#lib/components/load-more.svelte";
	import NewRows from "#lib/components/new-rows.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import { queries } from "#lib/queries.ts";

	const STATUSES = [
		{ value: "all", label: "All" },
		{ value: "ok", label: "Succeeded" },
		{ value: "error", label: "Failed" },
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
		columns={decreeColumns}
		filterable
		href={(d) => `/decrees/${d.id}`}
		empty={status === "all" ? "No decrees yet." : "No decrees like that."}
	>
		{#snippet toolbar()}<Segmented label="Status" options={STATUSES} value={status} onchange={show} />{/snippet}
		{#snippet footer()}<LoadMore query={decrees} />{/snippet}
	</DataTable>
</div>
