<script lang="ts" generics="TData">
	import { scopedPath } from "#lib/guild.ts";
	import {
		getCoreRowModel,
		getFilteredRowModel,
		getSortedRowModel,
		type SortingState,
	} from "@tanstack/table-core";
	import { type Snippet, untrack } from "svelte";
	import { goto } from "$app/navigation";
	import { IsMobile } from "#lib/hooks/is-mobile.svelte.ts";
	import type { AnyColumn } from "#lib/columns.ts";
	import { createSvelteTable, FlexRender } from "#lib/components/ui/data-table/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import LoadError from "#lib/components/load-error.svelte";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Table from "#lib/components/ui/table/index.js";

	interface Props {
		/** Undefined while loading. */
		data: TData[] | undefined;
		columns: AnyColumn<TData>[];
		/** Why it couldn't load. */
		error?: Error | null;
		/** Tries loading again (its query's refetch), offered beside the error. */
		retry?: () => unknown;
		empty?: string;
		/** Shows a box that filters rows by any text in them. */
		filterable?: boolean;
		sorting?: SortingState;
		/** Under the table, e.g. a "Load more" button. */
		footer?: Snippet;
		/** Beside the filter box, e.g. status chips. */
		toolbar?: Snippet;
		/** The page a row opens: the whole row is then clickable (its own links and buttons still work). */
		href?: (row: TData) => string;
		/** Shows only the first this many rows, after sorting and filtering (so sorting covers every row). */
		limit?: number;
		/** How a row reads on a phone, as a compact item in place of the table's columns. */
		card?: Snippet<[TData]>;
		label: string;
		/** Inside a box of its own (a Panel): no border or rounding of the table's own, only a line above it. */
		flush?: boolean;
	}

	let { data, columns, error = null, retry, empty = "Nothing here yet.", filterable = false, sorting: initial = [], footer, toolbar, href, card, limit, label, flush = false }: Props = $props();
	const frame = $derived(flush ? "border-t" : "overflow-hidden rounded-lg border bg-card");
	const mobile = new IsMobile(640);

	/** Where a column's header and cells go: right for figures, hidden on narrow screens for minor ones. */
	const placement = (meta: { numeric?: boolean; minor?: boolean } | undefined) => [meta?.numeric && "text-right tabular-nums", meta?.minor && "hidden md:table-cell"];
	/** A figure's sort button sits flush right, over the figures. */
	const headPlacement = (meta: { numeric?: boolean; minor?: boolean } | undefined) => [...placement(meta), meta?.numeric && "[&_[data-slot=button]]:-mr-2.5 [&_[data-slot=button]]:ml-0"];

	/** How a header's column is sorted, for screen readers: on the header cell itself, and only on the one sorted by. */
	const ariaSort = (sorted: false | "asc" | "desc") => (sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : undefined);

	/** Whether a click inside a row was on something of its own (a link, a button, a field), which the row mustn't also act on. */
	const clickedControl = (event: MouseEvent) =>
		event.target instanceof Element && !!event.target.closest("a, button, input, select, textarea, [role=button]");

	function open(event: MouseEvent, row: TData) {
		if (!href || clickedControl(event)) return;
		if (event.metaKey || event.ctrlKey) window.open(scopedPath(href(row)), "_blank", "noopener");
		else void goto(href(row));
	}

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

<div class="grid min-w-0 gap-3">
	{#if filterable || toolbar}
		<div class="flex flex-wrap items-center gap-2">
			{#if filterable}<Input class="h-8 max-w-xs" placeholder="Filter…" aria-label={`Filter ${label}`} bind:value={filter} />{/if}
			{@render toolbar?.()}
		</div>
	{/if}
	{#if error}
		<LoadError what={label} {error} {retry} />
	{/if}
	{#if error && data === undefined}
		<!-- Nothing to show but why: no empty table under it. -->
	{:else if card && mobile.current}
		<ul class={["divide-y", frame]} aria-label={label}>
			{#if data === undefined && !error}
				{#each { length: 5 }, i (i)}<li class="p-3"><Skeleton class="h-10 w-full" /></li>{/each}
			{:else}
				{#each table.getRowModel().rows.slice(0, limit) as row (row.id)}
					<li>
						{#if href}
							<div
								role="link"
								tabindex="0"
								class="cursor-pointer px-3 py-2.5 outline-none focus-visible:bg-muted/50 active:bg-muted/50"
								onclick={(event: MouseEvent) => open(event, row.original)}
								onkeydown={(event: KeyboardEvent) => event.key === "Enter" && goto(href(row.original))}
							>
								{@render card(row.original)}
							</div>
						{:else}
							<div class="px-3 py-2.5">{@render card(row.original)}</div>
						{/if}
					</li>
				{:else}
					<li class="px-3 py-8 text-center text-sm text-muted-foreground">{filter ? "Nothing matches." : empty}</li>
				{/each}
			{/if}
		</ul>
	{:else}
	<div class={frame}>
		<Table.Root aria-label={label}>
			<Table.Header>
				{#each table.getHeaderGroups() as group (group.id)}
					<Table.Row>
						{#each group.headers as header (header.id)}
							<Table.Head class={["bg-muted/50 first:pl-4 last:pr-4", ...headPlacement(header.column.columnDef.meta)]} aria-sort={ariaSort(header.column.getIsSorted())}>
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
					{#each table.getRowModel().rows.slice(0, limit) as row (row.id)}
						<Table.Row class={href && "cursor-pointer"} onclick={(event: MouseEvent) => open(event, row.original)}>
							{#each row.getVisibleCells() as cell (cell.id)}
								<Table.Cell class={["align-middle first:pl-4 last:pr-4", ...placement(cell.column.columnDef.meta)]}>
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
	{/if}
	{@render footer?.()}
</div>
