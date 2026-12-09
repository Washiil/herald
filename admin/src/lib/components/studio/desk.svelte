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
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import { type Snippet, untrack } from "svelte";
	import { beforeNavigate, goto } from "$app/navigation";
	import type { StudioSessionDetail, StudioSessionHead, StudioSessionPatch } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import { Autosave } from "#lib/autosave.svelte.ts";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import ProblemsBadge from "#lib/components/problems-badge.svelte";
	import ChatPane from "#lib/components/studio/chat-pane.svelte";
	import RunPane from "#lib/components/studio/run-pane.svelte";
	import SaveStatus from "#lib/components/studio/save-status.svelte";
	import SessionPicker from "#lib/components/studio/session-picker.svelte";
	import * as Resizable from "#lib/components/ui/resizable/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { IsMobile } from "#lib/hooks/is-mobile.svelte.ts";
	import { keys, queries } from "#lib/queries.ts";
	import type { StudioVisit } from "#lib/studio/visit.svelte.ts";

	/**
	 * Building one task with Claude: the chat on the left, the code in the middle and the task as it runs on the right.
	 * `start` is the session as it was opened (null for a new task's, which gets a session once something is typed);
	 * from then on this keeps it, saving the draft and title as they're typed.
	 */
	let { visit, start }: { visit: StudioVisit; start: StudioSessionDetail | null } = $props();
	const opened = untrack(() => start);
	const client = useQueryClient();

	let taskId = $state(opened?.task_id ?? null);
	const linked = $derived(taskId !== null);
	const task = createQuery(() => ({ ...queries.task(taskId ?? ""), enabled: linked }));
	const t = $derived(linked ? task.data : undefined);
	// The draft is the session's. The task's code (none for a new task) is compared with it three ways, through the code the
	// draft last matched: an untouched draft follows the task, an edited one is known to be behind.
	const editing = new CodeEditing(() => (linked ? task.data?.code : undefined), {
		kept: { draft: opened?.draft ?? "", base: opened?.base ?? null },
		guardLeave: false,
	});
	let title = $state(opened?.title ?? "");
	// The top bar names the session after "Studio", except on a phone, where it shows only that name: the title bar has it already.
	const phone = new IsMobile(640);
	nameDetail(() => (visit.id === null ? null : phone.current ? "Studio" : title.trim() || "Untitled task"));

	const saver = new Autosave<StudioSessionPatch>({ save, saved: { title: opened?.title ?? "", draft: opened?.draft ?? "", base: opened?.base ?? null } });
	// The draft saves as it's typed, and so does the live code it matches, when it loads or the task changes.
	$effect(() => {
		const changes = { draft: editing.draft, base: editing.base };
		untrack(() => saver.change(changes));
	});
	/** Set once this visit is over (leaving, or the session deleted): nothing more may start a session or move the URL. */
	let over = false;

	/** Saves what changed; a new task's first change starts its session, which the URL then names. */
	async function save(changes: StudioSessionPatch, { unloading }: { unloading: boolean }) {
		const how = { keepalive: unloading }; // so it outlives a closing page, if it's small enough to (see api.ts)
		if (visit.id !== null) {
			await api.send<StudioSessionHead>("PATCH", `/api/studio/sessions/${visit.id}`, changes, how);
			return;
		}
		const made = await api.send<StudioSessionHead>("POST", "/api/studio/sessions", { title, draft: editing.draft }, how);
		visit.id = made.id;
		void client.invalidateQueries({ queryKey: keys.studio });
		if (!over) await goto(`/studio/${made.id}`, { replace: true, reset: false });
	}

	// Leaving saves what's waiting first, as a request that outlives the page if it's closing. Unsaved changes after a
	// failed save ask first. Moving to this visit's own URL (once its session starts) isn't leaving.
	beforeNavigate(({ to, cancel, willUnload }) => {
		if (to?.route.id === "/(app)/studio/[[session]]" && to.params?.session === String(visit.id)) return;
		if (saver.status === "failed" && (willUnload || !confirm("Your latest changes couldn't be saved. Leave anyway?"))) {
			cancel();
			return;
		}
		over = true;
		void saver.flush(willUnload);
	});

	const remove = action({
		run: (id: number) => {
			client.removeQueries({ queryKey: queries.studioSession(id).queryKey }); // going for good: no point refetching it
			return api.send("DELETE", `/api/studio/sessions/${id}`);
		},
		affects: ["studio"],
		done: () => (linked ? `Session deleted; task ${taskId} is untouched.` : "Session deleted."),
	});
	/** Deletes the session; what's waiting to save goes with it, but only once it's gone. */
	function deleteSession() {
		if (visit.id === null) return;
		remove.mutate(visit.id, {
			onSuccess: () => {
				saver.cancel();
				over = true;
				void goto("/studio");
			},
		});
	}

	const narrow = new IsMobile(PANES_FROM);
	let tab = $state<PaneId>("chat");
	const bodies: Record<PaneId, Snippet> = { chat, code, run };
</script>

<!-- Hidden (a phone locking, the tab switched away): save now, in case the page never comes back. It's still alive, so as usual. -->
<svelte:document onvisibilitychange={() => document.visibilityState === "hidden" && void saver.flush()} />

{#snippet chat()}
	<ChatPane {linked} />
{/snippet}

{#snippet code()}
	<CodeEditor
		bind:value={editing.draft}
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

<div class="flex h-11 shrink-0 items-center gap-2 border-b px-2 md:px-3">
	<SessionPicker current={visit.id} ondelete={deleteSession} />
	<input
		class="h-8 min-w-0 flex-1 truncate rounded-md bg-transparent px-2 text-sm font-medium outline-none placeholder:text-muted-foreground hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50"
		bind:value={title}
		oninput={() => saver.change({ title })}
		maxlength={200}
		placeholder="Untitled task"
		aria-label="What the task is called"
	/>
	<ProblemsBadge problems={editing.problems} />
	<SaveStatus {saver} />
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
