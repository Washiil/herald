<script lang="ts" generics="TData">
	import ArrowUpDown from "@lucide/svelte/icons/arrow-up-down";
	import type { Column } from "@tanstack/table-core";
	import { Button } from "#lib/components/ui/button/index.js";

	let { column, title }: { column: Column<TData>; title: string } = $props();
	const sorted = $derived(column.getIsSorted());
</script>

<Button
	variant="ghost"
	size="sm"
	class="-ml-2 px-2 text-xs font-normal text-muted-foreground hover:text-foreground"
	onclick={() => column.toggleSorting(sorted === "asc")}
	aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
>
	{title}
	<ArrowUpDown class="size-3.5 opacity-60" />
</Button>
