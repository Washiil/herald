<script lang="ts" module>
	import Activity from "@lucide/svelte/icons/activity";
	import CodeXml from "@lucide/svelte/icons/code-xml";
	import MessagesSquare from "@lucide/svelte/icons/messages-square";
	import type { Component } from "svelte";

	interface PaneSpec {
		title: string;
		icon: Component;
		/** Its share of the width at first, and the least it can be dragged to, in percent. */
		size: number;
		min: number;
	}

	/** The Studio's panes, left to right (tabs in the same order on a narrow screen). A new one needs an entry here and a body below. */
	const PANES = [
		{ id: "chat", title: "Chat", icon: MessagesSquare, size: 30, min: 20 },
		{ id: "code", title: "Code", icon: CodeXml, size: 44, min: 25 },
		{ id: "run", title: "Run", icon: Activity, size: 26, min: 18 },
	] as const satisfies readonly (PaneSpec & { id: string })[];
	type PaneId = (typeof PANES)[number]["id"];

	/** Below this width (in px) the panes become tabs: three side by side need room. */
	const PANES_FROM = 1024;
</script>

<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import type { Snippet } from "svelte";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import ProblemsBadge from "#lib/components/problems-badge.svelte";
	import ChatPane from "#lib/components/studio/chat-pane.svelte";
	import RunPane from "#lib/components/studio/run-pane.svelte";
	import * as Resizable from "#lib/components/ui/resizable/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { IsMobile } from "#lib/hooks/is-mobile.svelte.ts";
	import { queries } from "#lib/queries.ts";

	/**
	 * Building one task with Claude: the chat on the left, the code in the middle and the task as it runs on the right.
	 * `taskId` links it to an existing task, whose code it starts from. Built afresh for each (the page keys it).
	 */
	let { taskId }: { taskId: string | null } = $props();
	const linked = $derived(taskId !== null);
	const task = createQuery(() => ({ ...queries.task(taskId ?? ""), enabled: linked }));
	const t = $derived(linked ? task.data : undefined);
	const editing = new CodeEditing(() => (linked ? task.data?.code : ""));

	/** What the task is called (its description); the linked task's until it's typed over. */
	let typedTitle = $state<string | null>(null);
	const title = $derived(typedTitle ?? t?.description ?? "");

	const narrow = new IsMobile(PANES_FROM);
	let tab = $state<PaneId>("chat");
	const bodies: Record<PaneId, Snippet> = { chat, code, run };
</script>

{#snippet chat()}
	<ChatPane {linked} />
{/snippet}

{#snippet code()}
	<CodeEditor
		bind:value={editing.draft}
		readonly={linked && editing.base === null}
		problems={editing.problems}
		label="The task's code"
		placeholder={linked ? undefined : "Ask Claude for the task in the chat, or write its setup here."}
		height="auto"
		class="min-h-0 flex-1 rounded-none border-0"
	/>
{/snippet}

{#snippet run()}
	<RunPane {linked} task={t} failed={task.error?.message} />
{/snippet}

<div class="flex h-11 shrink-0 items-center gap-3 border-b px-3 md:px-4">
	<input
		class="-mx-2 h-8 min-w-0 flex-1 truncate rounded-md bg-transparent px-2 text-sm font-medium outline-none placeholder:text-muted-foreground hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
		value={title}
		oninput={(e) => (typedTitle = e.currentTarget.value)}
		placeholder="Untitled task"
		aria-label="What the task is called"
	/>
	<ProblemsBadge problems={editing.problems} />
</div>

{#if narrow.current}
	<Tabs.Root bind:value={tab} class="min-h-0 flex-1 gap-0">
		<div class="border-b px-3 py-2">
			<Tabs.List class="w-full">
				{#each PANES as pane (pane.id)}
					<Tabs.Trigger value={pane.id}><pane.icon />{pane.title}</Tabs.Trigger>
				{/each}
			</Tabs.List>
		</div>
		{#each PANES as pane (pane.id)}
			<Tabs.Content value={pane.id} class="flex min-h-0 flex-1 flex-col">{@render bodies[pane.id]()}</Tabs.Content>
		{/each}
	</Tabs.Root>
{:else}
	<Resizable.PaneGroup direction="horizontal" autoSaveId="herald-studio-panes" class="min-h-0 flex-1">
		{#each PANES as pane, i (pane.id)}
			<!-- Above the panes, or Monaco's margin covers the handle and only the header strip drags. -->
			{#if i}<Resizable.Handle class="z-10" />{/if}
			<Resizable.Pane id={pane.id} order={i + 1} defaultSize={pane.size} minSize={pane.min} class="flex min-h-0 flex-col">
				<h2 class="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs font-medium text-muted-foreground">
					<pane.icon class="size-3.5" />{pane.title}
				</h2>
				{@render bodies[pane.id]()}
			</Resizable.Pane>
		{/each}
	</Resizable.PaneGroup>
{/if}
