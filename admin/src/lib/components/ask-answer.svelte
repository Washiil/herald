<script lang="ts">
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import { createQuery } from "@tanstack/svelte-query";
	import type { AskResponse } from "$api";
	import { hasTable, isSnowflake, resultColumns } from "#lib/ask.ts";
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
	const show = (value: unknown) => {
		const person = isSnowflake(value) ? people.get(String(value)) : undefined;
		return person ? renderComponent(UserCell, { id: person.id, name: person.name, avatar: person.avatar }) : undefined;
	};
	const columns = $derived(answer.table ? resultColumns(answer.table.columns, answer.table.rows, show) : []);
	/** Claude wrote the result out itself, so the table would say it twice. */
	const tucked = $derived(hasTable(answer.answer));
</script>

{#snippet result()}
	{#if answer.table}
		<div class="max-h-96 overflow-auto rounded-lg">
			<DataTable label="the result" data={answer.table.rows} {columns} empty="The query returned no rows." />
		</div>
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
