<script lang="ts">
	import CodeXml from "@lucide/svelte/icons/code-xml";
	import Save from "@lucide/svelte/icons/save";
	import LoadError from "#lib/components/load-error.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import { createQuery } from "@tanstack/svelte-query";
	import type { OrderDetail, OrderEditRequest } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import CodeWorkbench from "#lib/components/code-workbench.svelte";
	import CopilotPanel from "#lib/components/copilot-panel.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import UserCell from "#lib/components/user-cell.svelte";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { queries } from "#lib/queries.ts";

	/** Built afresh for each order (the page keys it), so nothing carries over from one to the next. */
	let { name }: { name: string } = $props();
	const order = createQuery(() => queries.order(name));
	const o = $derived(order.data);
	const editing = new CodeEditing(() => order.data?.code);

	const save = action({
		run: (code: string) => api.send<OrderDetail>("PUT", `/api/orders/${name}`, { code } satisfies OrderEditRequest),
		affects: ["orders"],
		done: (_saved, code) => {
			editing.saved(code);
			return `Order "${name}" saved.`;
		},
		failed: (err) => editing.showRefusal(err),
	});

	function saveCode() {
		if (editing.dirty && !save.isPending) save.mutate(editing.draft);
	}
</script>

{#if order.isError}
	<LoadError what="this order" error={order.error} retry={order.refetch} />
{:else if !o}
	<Skeleton class="h-96 w-full" />
{:else}
	<PageHeader title={o.name} description={o.description}>
		{#snippet meta()}<span class="text-muted-foreground">cast {o.uses} time{o.uses === 1 ? "" : "s"}</span>{/snippet}
	</PageHeader>

	{#if o.owner_id}
		<Alert class="mb-3">
			<AlertDescription>
				A courtier's order: it keeps courtier limits whoever casts it, edits here included, and <UserCell {...o.owner} /> can
				still change or delete it.
			</AlertDescription>
		</Alert>
	{/if}

	<CodeWorkbench {editing} thing="order" onsave={saveCode}>
		{#snippet toolbar()}
			<Button disabled={!editing.dirty || save.isPending} onclick={saveCode} title="Save the new code (Ctrl+S)"><Save />{save.isPending ? "Saving…" : "Save"}</Button>
			<MonarchOnly>
				<Button variant="outline" href={`/studio?order=${encodeURIComponent(o.name)}`} title="Work on it with Claude, turn by turn"><CodeXml /> Open in Studio</Button>
			</MonarchOnly>
		{/snippet}
		{#snippet side()}
			<Tabs.Root value="details">
				<Tabs.List>
					<Tabs.Trigger value="details">Details</Tabs.Trigger>
					<MonarchOnly><Tabs.Trigger value="copilot">Copilot</Tabs.Trigger></MonarchOnly>
				</Tabs.List>
				<Tabs.Content value="details" class="pt-3">
					<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
						<dt class="text-muted-foreground">Owner</dt>
						<dd><UserCell {...o.owner} /></dd>
						<dt class="text-muted-foreground">Cast</dt>
						<dd>{o.uses} times, last <RelativeTime at={o.last_used_at} /></dd>
						<dt class="text-muted-foreground">Saved</dt>
						<dd><RelativeTime at={o.created_at} /></dd>
					</dl>
				</Tabs.Content>
				<MonarchOnly>
					<Tabs.Content value="copilot" class="pt-3">
						<CopilotPanel kind="order" id={o.name} code={editing.draft} onuse={(code) => (editing.draft = code)} />
					</Tabs.Content>
				</MonarchOnly>
			</Tabs.Root>
		{/snippet}
	</CodeWorkbench>
{/if}
