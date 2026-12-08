<script lang="ts" generics="TData">
	import {
		getCoreRowModel,
		getFilteredRowModel,
		getSortedRowModel,
		type SortingState,
	} from "@tanstack/table-core";
	import { type Snippet, untrack } from "svelte";
	import type { AnyColumn } from "#lib/columns.ts";
	import { createSvelteTable, FlexRender } from "#lib/components/ui/data-table/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Table from "#lib/components/ui/table/index.js";

	interface Props {
		/** Undefined while loading. */
		data: TData[] | undefined;
		columns: AnyColumn<TData>[];
		/** Why it couldn't load. */
		error?: Error | null;
		empty?: string;
		/** Shows a box that filters rows by any text in them. */
		filterable?: boolean;
		sorting?: SortingState;
		/** Under the table, e.g. a "Load more" button. */
		footer?: Snippet;
		label: string;
	}

	let { data, columns, error = null, empty = "Nothing here yet.", filterable = false, sorting: initial = [], footer, label }: Props = $props();

	let sorting = $state<SortingState>(untrack(() => initial)); // where it starts; the reader re-sorts from there
	let filter = $state("");

	const table = createSvelteTable({
		get data() {
			return data ?? [];
		},
		get columns() {
			return columns;
		},
		state: {
			get sorting() {
				return sorting;
			},
			get globalFilter() {
				return filter;
			},
		},
		onSortingChange: (update) => (sorting = typeof update === "function" ? update(sorting) : update),
		onGlobalFilterChange: (update) => (filter = typeof update === "function" ? update(filter) : update),
		getCoreRowModel: getCoreRowModel(),
		getSortedRowModel: getSortedRowModel(),
		getFilteredRowModel: getFilteredRowModel(),
	});
</script>

<div class="grid gap-3">
	{#if filterable}
		<Input class="max-w-xs" placeholder="Filter…" aria-label={`Filter ${label}`} bind:value={filter} />
	{/if}
	{#if error}
		<p class="text-sm text-destructive" role="alert">Couldn't load {label}: {error.message}</p>
	{/if}
	<div class="rounded-md border">
		<Table.Root aria-label={label}>
			<Table.Header>
				{#each table.getHeaderGroups() as group (group.id)}
					<Table.Row>
						{#each group.headers as header (header.id)}
							<Table.Head>
								{#if !header.isPlaceholder}
									<FlexRender content={header.column.columnDef.header} context={header.getContext()} />
								{/if}
							</Table.Head>
						{/each}
					</Table.Row>
				{/each}
			</Table.Header>
			<Table.Body>
				{#if data === undefined && !error}
					{#each { length: 5 }, i (i)}
						<Table.Row>
							<Table.Cell colspan={columns.length}><Skeleton class="h-5 w-full" /></Table.Cell>
						</Table.Row>
					{/each}
				{:else}
					{#each table.getRowModel().rows as row (row.id)}
						<Table.Row>
							{#each row.getVisibleCells() as cell (cell.id)}
								<Table.Cell class="align-top">
									<FlexRender content={cell.column.columnDef.cell} context={cell.getContext()} />
								</Table.Cell>
							{/each}
						</Table.Row>
					{:else}
						<Table.Row>
							<Table.Cell colspan={columns.length} class="h-24 text-center text-muted-foreground">{filter ? "Nothing matches." : empty}</Table.Cell>
						</Table.Row>
					{/each}
				{/if}
			</Table.Body>
		</Table.Root>
	</div>
	{@render footer?.()}
</div>
