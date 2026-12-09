<script lang="ts">
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import { createQuery } from "@tanstack/svelte-query";
	import type { AskResponse } from "$api";
	import { cellText, hasTable, isSnowflake, resultColumns } from "#lib/ask.ts";
	import { sortable } from "#lib/columns.ts";
	import Truncated from "#lib/components/truncated.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import AnswerChart from "#lib/components/answer-chart.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import Markdown from "#lib/components/markdown.svelte";
	import * as Collapsible from "#lib/components/ui/collapsible/index.js";
	import { renderComponent } from "#lib/components/ui/data-table/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { queries } from "#lib/queries.ts";

	/**
	 * One answer: what Claude said, a chart if it suggested one, the table its last query returned (tucked away with the
	 * SQL when Claude already wrote it out as a table), and the SQL it ran. What it cost is the caller's to show.
	 */
	let { answer }: { answer: AskResponse } = $props();

	/** Results hold people as ids: shown by name, as everywhere in the panel, when Herald knows them. */
	const users = createQuery(() => queries.users());
	const people = $derived(new Map(users.data?.map((u) => [u.id, u])));
	/** A cell: a known person as themself; anything else cut to a line, whole on hover. */
	const show = (value: unknown) => {
		const person = isSnowflake(value) ? people.get(String(value)) : undefined;
		if (person) return renderComponent(UserCell, { id: person.id, name: person.name, avatar: person.avatar });
		return renderComponent(Truncated, { text: cellText(value), max: 40, expand: false, width: "max-w-[40vw] md:max-w-xs" });
	};
	/** Rows shown before "Show all": enough to read at a glance without a scroller inside the answer. */
	const FIRST_ROWS = 10;
	let allRows = $state(false);
	const columns = $derived(answer.table ? resultColumns(answer.table.columns, answer.table.rows, { show, header: (name) => sortable<unknown[]>(name) }) : []);
	/** Claude wrote the result out itself, so the table would say it twice. */
	const tucked = $derived(hasTable(answer.answer));
</script>

{#snippet result()}
	{#if answer.table}
		<DataTable label="the result" data={answer.table.rows} {columns} limit={allRows ? undefined : FIRST_ROWS} empty="The query returned no rows.">
			{#snippet footer()}
				{#if answer.table && answer.table.rows.length > FIRST_ROWS}
					<div class="flex items-center gap-2 text-xs text-muted-foreground">
						<span>{allRows ? answer.table.rows.length : FIRST_ROWS} of {answer.table.rows.length} rows</span>
						<Button variant="link" size="xs" class="h-auto p-0" onclick={() => (allRows = !allRows)}>{allRows ? "Show fewer" : "Show all"}</Button>
					</div>
				{/if}
			{/snippet}
		</DataTable>
	{/if}
{/snippet}

<div class="grid gap-3">
	<Markdown text={answer.answer} />
	{#if answer.chart && answer.table}<AnswerChart spec={answer.chart} columns={answer.table.columns} rows={answer.table.rows} />{/if}
	{#if !tucked}{@render result()}{/if}
	{#if answer.queries.length}
		<Collapsible.Root>
			<Collapsible.Trigger class="group flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
				<ChevronRight class="size-4 transition-transform group-data-[state=open]:rotate-90" />
				{answer.queries.length === 1 ? "The query it ran" : `The ${answer.queries.length} queries it ran`}{tucked && answer.table ? ", and the result" : ""}
			</Collapsible.Trigger>
			<Collapsible.Content class="grid gap-2 pt-2">
				{#each answer.queries as sql, i (i)}<pre class="overflow-auto rounded-md bg-muted p-3 text-xs">{sql}</pre>{/each}
				{#if tucked}{@render result()}{/if}
			</Collapsible.Content>
		</Collapsible.Root>
	{/if}
</div>
