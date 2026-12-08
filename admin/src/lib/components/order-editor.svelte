<script lang="ts">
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
	<p class="text-sm text-destructive" role="alert">{order.error.message}</p>
{:else if !o}
	<Skeleton class="h-96 w-full" />
{:else}
	<div class="mb-3 flex flex-wrap items-center gap-2">
		<h2 class="text-xl font-semibold">Order <span class="font-mono">{o.name}</span></h2>
		<span class="text-sm text-muted-foreground">{o.description}</span>
	</div>

	{#if o.owner_id}
		<Alert class="mb-3">
			<AlertDescription>
				A courtier's order: it keeps courtier limits whoever casts it, edits here included, and <UserCell id={o.owner_id} /> can
				still change or delete it.
			</AlertDescription>
		</Alert>
	{/if}

	<CodeWorkbench {editing} thing="order" onsave={saveCode}>
		{#snippet toolbar()}
			<Button disabled={!editing.dirty || save.isPending} onclick={saveCode}>{save.isPending ? "Saving…" : "Save"}</Button>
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
						<dd><UserCell id={o.owner_id} name={o.owner_id ? undefined : "the monarch"} /></dd>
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
