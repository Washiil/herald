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
	/** From this width (in px) a pane shows a diff side by side, else one version above the other. */
	const SIDE_BY_SIDE_FROM = 700;
</script>

<script lang="ts">
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import { type Snippet, untrack } from "svelte";
	import { beforeNavigate } from "$app/navigation";
	import type { Effort, StudioSessionDetail } from "$api";
	import GitCompare from "@lucide/svelte/icons/git-compare";
	import Undo2 from "@lucide/svelte/icons/undo-2";
	import X from "@lucide/svelte/icons/x";
	import CodeDiff from "#lib/components/code-diff.svelte";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import ProblemsBadge from "#lib/components/problems-badge.svelte";
	import ChatPane from "#lib/components/studio/chat-pane.svelte";
	import DeployButton from "#lib/components/studio/deploy-button.svelte";
	import ModelChoice from "#lib/components/studio/model-choice.svelte";
	import RunPane from "#lib/components/studio/run-pane.svelte";
	import RunStatus from "#lib/components/studio/run-status.svelte";
	import SaveStatus from "#lib/components/studio/save-status.svelte";
	import SessionPicker from "#lib/components/studio/session-picker.svelte";
	import * as Resizable from "#lib/components/ui/resizable/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import { CodeEditing } from "#lib/editing.svelte.ts";
	import { IsMobile } from "#lib/hooks/is-mobile.svelte.ts";
	import { withMod } from "#lib/keys.ts";
	import { keys, queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { StudioChat } from "#lib/studio/chat.svelte.ts";
	import { deployButton } from "#lib/studio/deploy.ts";
	import { Deployer } from "#lib/studio/deployer.svelte.ts";
	import { ownerNotice } from "#lib/studio/owner.ts";
	import { TaskFeed } from "#lib/studio/feed.svelte.ts";
	import { StudioSession } from "#lib/studio/session.svelte.ts";
	import { sentWith, versionNumbers } from "#lib/studio/versions.ts";
	import type { PaneView } from "#lib/studio/views.ts";
	import type { StudioVisit } from "#lib/studio/visit.svelte.ts";

	/**
	 * Building one task with Claude: the chat on the left, the code in the middle and the task as it runs on the right.
	 * `start` is the session as it was opened (null for a new task's, which gets a session once something is typed);
	 * from then on this keeps it, saving the draft, title and model as they change, and holds its chat with Claude. A session
	 * opened here is its owner's (or one the monarch may see), editable unless viewing the panel as someone else.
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
		editable: () => !session.viewingAs,
	});
	/** A courtier's session asks Claude with Herald's own model and effort, whoever is at it: only the monarch's own may choose. */
	const choosesModel = $derived(session.isMonarch && (opened?.user_id ?? null) === null);
	/** Whom it acts for, said when that isn't the viewer: someone else's session, or a task of someone else's it's linked to. */
	const notice = $derived(ownerNotice(session.user?.id, opened?.owner ?? null, t?.owner ?? null));
	let title = $state(opened?.title ?? "");
	let model = $state(opened?.model ?? null);
	let effort = $state<Effort | null>(opened?.effort ?? null);
	/** The server a start puts the task in; null for the home one. */
	let guildId = $state(opened?.guild_id ?? null);
	// The top bar names the session after "Studio", except on a phone, where it shows only that name: the title bar has it already.
	const phone = new IsMobile(640);
	nameDetail(() => (visit.id === null ? null : phone.current ? "Studio" : title.trim() || "Untitled task"));

	// (A desk is one visit's: the Studio makes a new one for another visit, so the visit is taken once.)
	const kept = new StudioSession({ visit: untrack(() => visit), opened, client, fresh: () => ({ title, draft: editing.draft }), taskId: () => taskId });
	const saver = kept.saver;
	// The draft saves as it's typed, and so does the live code it matches, when it loads or the task changes.
	$effect(() => {
		if (editing.readOnly) return;
		const changes = { draft: editing.draft, base: editing.base };
		untrack(() => saver.change(changes));
	});
	beforeNavigate((navigation) => kept.leave(navigation));

	const chat = new StudioChat(opened?.messages ?? [], {
		// A turn goes out with what's been changed saved first, the model included.
		session: () => kept.saved(),
		code: () => editing.draft,
		load: (code) => (editing.draft = code),
		named: (suggested) => {
			if (title.trim()) return; // a name typed in stays
			title = suggested;
			saver.change({ title });
		},
	});
	$effect(() => () => chat.stop()); // leaving stops the reply being written (Herald keeps it as far as it got)

	function chooseModel(choice: { model: string | null; effort: Effort | null }) {
		({ model, effort } = choice);
		saver.change(choice);
	}

	const deployer = new Deployer({
		session: () => kept.saved(),
		code: () => editing.draft,
		codeChanged: () => editing.draft !== editing.base,
		description: () => title.trim() || "Untitled task",
		guildId: () => guildId,
		taskId: () => taskId,
		started: (session, { code, description }) => {
			// Herald linked the session itself: what it stored isn't sent again.
			saver.markSaved({ taskId: session.task_id, base: code, guildId: session.guild_id, title: session.title });
			({ task_id: taskId, guild_id: guildId } = session);
			// Its name, unless one was typed while it started (that one saves as usual, and renames the task on the next Update).
			if ((title.trim() || "Untitled task") === description) title = session.title;
			editing.saved(code); // the base the draft is compared with: what the task runs
			void client.invalidateQueries({ queryKey: keys.tasks });
		},
		updated: (code) => {
			if (code !== undefined) editing.saved(code);
			void client.invalidateQueries({ queryKey: keys.tasks });
		},
		refused: (err) => editing.showRefusal(err),
	});
	const button = $derived(
		deployButton({
			linked,
			live: t?.status === "active",
			deploying: deployer.deploying,
			codeChanged: editing.draft !== editing.base,
			titleChanged: t !== undefined && (title.trim() || "Untitled task") !== t.description,
			empty: !editing.draft.trim(),
			problems: editing.problems.length,
			conflict: editing.theirs !== null,
		}),
	);
	const deploy = () => deployer.run(button.action);
	/** Until the linked task loads, it isn't known whether it's live: the button waits. */
	const loadingTask = $derived(linked && !t);

	/** The linked task's runs, errors and log lines, from the live stream. */
	let feed = $state<TaskFeed | null>(null);
	$effect(() => {
		const id = taskId;
		if (id === null) return;
		const watched = untrack(() => new TaskFeed(id));
		feed = watched;
		return watched.attach(() => void client.invalidateQueries({ queryKey: queries.task(id).queryKey }));
	});

	/**
	 * The Studio's shortcuts, wherever the focus is (the editor and the composer handle theirs first): Ctrl/⌘ S saves now,
	 * Ctrl/⌘ Enter sends what's in the composer, Esc stops the reply being written.
	 */
	function shortcut(event: KeyboardEvent) {
		if (editing.readOnly || event.defaultPrevented || event.isComposing || (event.target instanceof Element && event.target.closest('[role="dialog"]'))) return;
		const act = withMod(event) ? MOD_KEYS[event.key.toLowerCase()] : event.key === "Escape" && stoppable() ? () => chat.stop() : undefined;
		if (!act) return;
		event.preventDefault();
		act();
	}
	const MOD_KEYS: Record<string, () => void> = { s: () => void saver.flush(), enter: () => void chat.send() };
	/** Esc stops a reply being written, unless it's closing a menu or dialog (the model picker, say) instead. */
	const stoppable = () => chat.pending && !document.querySelector('[role="menu"], [role="dialog"], [role="alertdialog"]');

	/** Puts a prompt in the chat's composer (after what's there), and brings the chat forward on a narrow screen. */
	function sendToChat(prompt: string) {
		chat.composer = chat.composer.trim() ? `${chat.composer.trim()}\n\n${prompt}` : prompt;
		if (narrow.current) tab = "chat";
	}

	const narrow = new IsMobile(PANES_FROM);
	let tab = $state<PaneId>("chat");
	const bodies: Record<PaneId, Snippet> = { chat: chatPane, code: codePane, run: runPane };

	/** What each pane shows for a while instead of its own body, if anything (see PaneView). */
	const views = $state<Partial<Record<PaneId, PaneView>>>({});
	/** A view as the diff it shows: what it compares, and what can be done about it (each of which also closes it). */
	interface Diff {
		heading: string;
		original: string;
		modified: string;
		actions: { label: string; icon?: Component; outline?: boolean; run: () => void }[];
	}
	/** Each kind of view as its diff, or null once there's nothing to compare (the reply gone, say). */
	const DIFFS: { [K in PaneView["kind"]]: (view: Extract<PaneView, { kind: K }>) => Diff | null } = {
		changes: (view) => {
			const reply = chat.messages.find((m) => m.id === view.reply);
			const sent = reply ? sentWith(chat.messages, reply.id) : null;
			if (reply?.code == null || sent === null) return null;
			const version = versions.get(reply.id);
			return {
				heading: `v${version} compared with the code you sent`,
				original: sent,
				modified: reply.code,
				actions: [
					...(reply.code !== editing.draft ? [{ label: `Load v${version}`, icon: Undo2, run: () => chat.load(reply) }] : []),
					...(sent !== editing.draft ? [{ label: "Load the code it was sent with", outline: true, run: () => (editing.draft = sent) }] : []),
				],
			};
		},
		theirs: () =>
			editing.theirs === null
				? null
				: {
						heading: "The task's code now, compared with your draft",
						original: editing.theirs,
						modified: editing.draft,
						actions: [
							{ label: "Load theirs", outline: true, run: () => editing.loadTheirs() },
							{ label: "Keep mine", outline: true, run: () => editing.keepMine() },
						],
					},
	};
	/** Shows `view` in `pane`, bringing that pane forward on a narrow screen. */
	function show(pane: PaneId, view: PaneView) {
		views[pane] = view;
		if (narrow.current) tab = pane;
	}
	function close(pane: PaneId) {
		delete views[pane];
	}
	// A settled conflict (theirs loaded or mine kept, from the bar or the view) leaves nothing to compare.
	$effect(() => {
		if (editing.theirs === null && views.code?.kind === "theirs") close("code");
	});
	const versions = $derived(versionNumbers(chat.messages));
	/** How wide a pane's view is: a diff goes side by side from SIDE_BY_SIDE_FROM px. */
	let viewWidth = $state(0);
</script>

<!-- Hidden (a phone locking, the tab switched away): save now, in case the page never comes back. It's still alive, so as usual. -->
<svelte:document onvisibilitychange={() => document.visibilityState === "hidden" && void saver.flush()} />
<svelte:window onkeydown={shortcut} />

{#snippet chatPane()}
	<ChatPane
		{chat}
		{linked}
		draft={editing.draft}
		onchanges={(reply) => show("code", { kind: "changes", reply: reply.id })}
		changing={views.code?.kind === "changes" ? views.code.reply : null}
	/>
{/snippet}

{#snippet codePane()}
	{#if !editing.readOnly && editing.theirs !== null}
		<div class="flex flex-wrap items-center gap-2 border-b border-warning/30 bg-warning/10 px-3 py-1.5 text-xs" role="alert">
			<span class="font-medium text-warning">The task's code changed elsewhere while you were editing.</span>
			<span class="ml-auto flex flex-wrap gap-1">
				<Button size="xs" variant="outline" onclick={() => show("code", { kind: "theirs" })}><GitCompare /> Compare</Button>
				<Button size="xs" variant="outline" onclick={() => editing.loadTheirs()} title="Throw your edits away for the task's code now">Load theirs</Button>
				<Button size="xs" variant="outline" onclick={() => editing.keepMine()} title="Keep your draft: updating the task will replace its newer code, knowingly">Keep mine</Button>
			</span>
		</div>
	{/if}
	<CodeEditor
		bind:value={editing.draft}
		readonly={editing.readOnly}
		problems={editing.problems}
		onSave={() => void saver.flush()}
		onSubmit={editing.readOnly ? undefined : () => void chat.send()}
		label="The task's code"
		placeholder={linked ? undefined : "Ask Claude for the task in the chat, or write its setup here."}
		height="auto"
		class="min-h-0 flex-1 rounded-none border-0"
	/>
	<!-- A slim status line under the editor, as code editors have: what Herald finds wrong with the code. -->
	<div class="flex h-6 shrink-0 items-center gap-2 border-t px-3 text-[11px] text-muted-foreground">
		{#if editing.problems.length}<ProblemsBadge problems={editing.problems} />{:else}<span class="text-faint">No problems</span>{/if}
	</div>
{/snippet}

{#snippet diffView(view: PaneView, pane: PaneId)}
	<!-- (Each kind takes its own kind of view: the cast is what TypeScript can't follow.) -->
	{@const diff = (DIFFS[view.kind] as (view: PaneView) => Diff | null)(view)}
	{#if diff}
		<div class="flex min-h-0 flex-1 flex-col" bind:clientWidth={viewWidth}>
			<div class="flex flex-wrap items-center gap-2 border-b bg-muted/40 px-3 py-1.5">
				<span class="text-xs font-medium">{diff.heading}</span>
				<span class="ml-auto flex flex-wrap gap-1">
					{#each editing.readOnly ? [] : diff.actions as act (act.label)}
						<Button size="xs" variant={act.outline ? "outline" : "default"} onclick={() => (act.run(), close(pane))}>{#if act.icon}<act.icon />{/if}{act.label}</Button>
					{/each}
					<Button size="xs" variant="ghost" onclick={() => close(pane)}><X /> Back to editor</Button>
				</span>
			</div>
			<CodeDiff
				label={diff.heading}
				original={diff.original}
				modified={diff.modified}
				height="auto"
				layout={viewWidth >= SIDE_BY_SIDE_FROM ? "side-by-side" : "inline"}
				class="min-h-0 flex-1 rounded-none border-0"
			/>
		</div>
	{/if}
{/snippet}

<!-- A pane's own body, with what it shows for a while on top (the body stays, hidden: the editor keeps its undo history). -->
{#snippet paneBody(id: PaneId)}
	{@const view = views[id]}
	{#if view}{@render diffView(view, id)}{/if}
	<div class={["flex min-h-0 flex-1 flex-col", view && "hidden"]}>{@render bodies[id]()}</div>
{/snippet}

{#snippet runStatus()}
	{#if t}
		<RunStatus task={t} />
	{:else}
		<span class={task.isError ? "text-destructive" : "text-faint"}>{!linked ? "Not started" : task.isError ? "Couldn't load" : "Loading…"}</span>
	{/if}
{/snippet}

{#snippet runPane()}
	<RunPane {linked} task={t} failed={task.error?.message} {feed} outcome={deployer.outcome} ondismiss={() => deployer.dismiss()} onsend={sendToChat} status={runStatus} />
{/snippet}

<!-- The session's bar: what it's called and whether it's saved on the left; how it asks Claude, the other sessions and the
     one button that puts the code to work on the right (on a phone, a row under the name). -->
<div class="flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b px-2 py-1.5 sm:h-11 sm:flex-nowrap sm:py-0 md:px-3">
	<div class="flex w-full min-w-0 items-center gap-1.5 sm:w-auto sm:flex-1">
		<!-- As wide as what's typed (up to a point), so what follows sits right after it. -->
		<input
			class="h-7 max-w-80 min-w-24 truncate rounded-md bg-transparent px-2 text-sm font-medium outline-none field-sizing-content placeholder:text-muted-foreground hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring/50"
			bind:value={title}
			readonly={editing.readOnly}
			oninput={() => saver.change({ title })}
			maxlength={200}
			placeholder="Untitled task"
			aria-label="What the task is called"
		/>
		<SaveStatus {saver} />
	</div>
	<!-- On a phone, a row of its own under the name: the pickers on the left, the button that deploys on the right. -->
	<div class="flex w-full shrink-0 items-center gap-1.5 sm:ml-auto sm:w-auto">
		{#if choosesModel}<ModelChoice {model} {effort} onchange={chooseModel} />{/if}
		<SessionPicker current={visit.id} ondelete={() => kept.delete()} />
		{#if !editing.readOnly}
			<div class="ml-auto flex items-center gap-1.5 sm:ml-0">
				<DeployButton
					action={loadingTask ? "update" : button.action}
					why={loadingTask ? (task.isError ? "Couldn’t load the linked task." : "Loading the task…") : button.why}
					deploying={deployer.deploying}
					{guildId}
					onguild={(id) => ((guildId = id), saver.change({ guildId: id }))}
					onclick={deploy}
				/>
			</div>
		{/if}
	</div>
</div>

{#if notice}
	<p class="shrink-0 border-b bg-muted/40 px-3 py-1 text-xs text-muted-foreground" role="note">{notice}</p>
{/if}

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
			<Tabs.Content value={pane.id} class="flex min-h-0 flex-1 flex-col">{@render paneBody(pane.id)}</Tabs.Content>
		{/each}
	</Tabs.Root>
{:else}
	<Resizable.PaneGroup direction="horizontal" autoSaveId="herald-studio-panes" class="min-h-0 flex-1">
		{#each PANES as pane, i (pane.id)}
			<!-- Above the panes, or Monaco's margin covers the handle and only the header strip drags. -->
			{#if i}<Resizable.Handle class="z-10" />{/if}
			<Resizable.Pane id={pane.id} order={i + 1} defaultSize={pane.size} minSize={pane.min} class="flex min-h-0 flex-col" role="region" aria-label={pane.title}>
				{@render paneBody(pane.id)}
			</Resizable.Pane>
		{/each}
	</Resizable.PaneGroup>
{/if}
