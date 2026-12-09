<script lang="ts">
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import type { AskResponse } from "$api";
	import { resultColumns } from "#lib/ask.ts";
	import AnswerChart from "#lib/components/answer-chart.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import * as Collapsible from "#lib/components/ui/collapsible/index.js";

	/** One answer: what Claude said, the table its last query returned, a chart if it suggested one, and the SQL it ran (what it cost is the caller's to show). */
	let { answer }: { answer: AskResponse } = $props();
	const columns = $derived(answer.table ? resultColumns(answer.table.columns, answer.table.rows) : []);
</script>

<div class="grid gap-3">
	<Markdown text={answer.answer} />
	{#if answer.chart && answer.table}<AnswerChart spec={answer.chart} columns={answer.table.columns} rows={answer.table.rows} />{/if}
	{#if answer.table}<div class="max-h-96 overflow-auto rounded-lg"><DataTable label="the result" data={answer.table.rows} {columns} empty="The query returned no rows." /></div>{/if}
	{#if answer.queries.length}
		<Collapsible.Root>
			<Collapsible.Trigger class="flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
				<ChevronRight class="size-4" />
				{answer.queries.length} quer{answer.queries.length === 1 ? "y" : "ies"} it ran
			</Collapsible.Trigger>
			<Collapsible.Content>
				{#each answer.queries as sql, i (i)}<pre class="mt-2 overflow-auto rounded-md bg-muted p-3 text-xs">{sql}</pre>{/each}
			</Collapsible.Content>
		</Collapsible.Root>
	{/if}
</div>
