<script lang="ts">
	import { createInfiniteQuery } from "@tanstack/svelte-query";
	import { decreeColumns } from "#lib/columns.ts";
	import DataTable from "#lib/components/data-table.svelte";
	import LoadMore from "#lib/components/load-more.svelte";
	import NewRows from "#lib/components/new-rows.svelte";
	import { queries } from "#lib/queries.ts";

	const decrees = createInfiniteQuery(() => queries.decrees());
	const rows = $derived(decrees.data?.pages.flat());
</script>

<div class="grid gap-3">
	<NewRows topic="decrees" />
	<DataTable label="decrees" data={rows} error={decrees.error} columns={decreeColumns} filterable empty="No decrees yet.">
		{#snippet footer()}<LoadMore query={decrees} />{/snippet}
	</DataTable>
</div>
