<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import Hash from "@lucide/svelte/icons/hash";
	import MessageCircle from "@lucide/svelte/icons/message-circle";
	import { createQuery } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import type { CommandStatus } from "$api";
	import { taskColumns } from "#lib/columns.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import CodeEditor from "#lib/components/code-editor.svelte";
	import DataTable from "#lib/components/data-table.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import PageHeader from "#lib/components/page-header.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import StatusDot from "#lib/components/status-dot.svelte";
	import TriagePanel from "#lib/components/triage-panel.svelte";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import UserAvatar from "#lib/components/user-avatar.svelte";
	import UserCell from "#lib/components/user-cell.svelte";
	import { nameDetail } from "#lib/crumb.svelte.ts";
	import { usd } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";

	const decree = createQuery(() => queries.decree(Number(page.params.id)));
	const d = $derived(decree.data);
	nameDetail(() => (d ? `#${d.id}` : null));
	const failed = $derived(d?.status === "error");
	/** The tasks it started that the viewer may fix: triage is the court's, but a courtier changes only their own tasks. */
	const fixable = $derived(d?.tasks.filter((t) => session.mayChange(t)) ?? []);
	/** What the outcome is called, by how the decree ended: a failure or a decline is history, not an alarm. */
	const OUTCOME: Record<CommandStatus, { label: string; quiet: boolean }> = {
		running: { label: "How it ended", quiet: false },
		ok: { label: "How it ended", quiet: false },
		error: { label: "What went wrong", quiet: true },
		declined: { label: "Why it was declined", quiet: true },
	};
	/** A snippet's height: its lines, up to a screenful. */
	const height = (code: string) => `${Math.min(code.split("\n").length, 30) * 19 + 12}px`;
</script>

{#if decree.isError}
	<LoadError what="this decree" error={decree.error} retry={decree.refetch} />
{:else if !d}
	<Skeleton class="mb-6 h-16 w-full" />
	<Skeleton class="h-64 w-full" />
{:else}
	<PageHeader title={`Decree #${d.id}`} description={null}>
		{#snippet meta()}<StatusDot kind="decree" status={d.status} class="text-sm" />{/snippet}
	</PageHeader>

	<div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
		<div class="grid min-w-0 content-start gap-6">
			<Card.Root>
				<Card.Content class="grid gap-5">
					<div class="flex gap-3">
						<UserAvatar user={{ name: d.by.name ?? "?", avatar: d.by.avatar }} class="size-8" />
						<div class="grid min-w-0 gap-1">
							<span class="text-xs text-muted-foreground">
								{#if d.task_id}Task <EntityLink kind="task" id={d.task_id} /> asked, as {d.by.name ?? d.by.id}{:else}{d.by.name ?? d.by.id} asked{/if}
							</span>
							<p class="w-fit max-w-full rounded-lg bg-accent px-3 py-2 whitespace-pre-wrap wrap-anywhere">{d.text}</p>
						</div>
					</div>
					{#if d.outcome}
						<div class="flex gap-3">
							<BrandMark class="size-8 rounded-lg" />
							<div class="grid min-w-0 gap-1">
								<span class="text-xs text-muted-foreground">{OUTCOME[d.status].label}</span>
								<p class={["w-fit max-w-full rounded-lg border px-3 py-2 whitespace-pre-wrap wrap-anywhere", OUTCOME[d.status].quiet ? "bg-muted/50" : "bg-card"]}>
									{d.outcome}
								</p>
							</div>
						</div>
					{:else if d.status === "running"}
						<p class="pl-11 text-sm text-muted-foreground">Still running…</p>
					{/if}
				</Card.Content>
			</Card.Root>

			{#if failed && !session.viewingAs}
				<Card.Root>
					<Card.Header>
						<Card.Title>Why did this fail?</Card.Title>
						<Card.Description>Claude reads the decree, its code and how it ended, and suggests a cause and a fix.</Card.Description>
					</Card.Header>
					<Card.Content class="grid gap-3">
						<TriagePanel subject={{ commandId: d.id }} label="Ask Claude" />
						{#if fixable.length}
							<p class="text-sm">
								Fix the tasks it started in the editor:
								{#each fixable as task, i (task.id)}{i ? ", " : ""}<a class="font-mono underline" href={scopedPath(`/tasks/${task.id}`)}>{task.id}</a>{/each}
							</p>
						{/if}
					</Card.Content>
				</Card.Root>
			{/if}

			<Card.Root>
				<Card.Header>
					<Card.Title>Code it ran</Card.Title>
					<Card.Description>{d.code.length ? `${d.code.length} snippet${d.code.length === 1 ? "" : "s"}, in order` : "It ran no code."}</Card.Description>
				</Card.Header>
				{#if d.code.length}
					<Card.Content class="grid gap-5">
						{#each d.code as entry, i (i)}
							<section class="grid gap-2">
								<h3 class="flex flex-wrap items-center gap-2 text-sm">
									<span class="flex size-5 items-center justify-center rounded-full bg-muted text-xs tabular-nums">{i + 1}</span>
									<span class="font-medium">{entry.description}</span>
									<span class="rounded bg-muted px-1.5 font-mono text-[11px] text-muted-foreground">{entry.tool}</span>
								</h3>
								<CodeEditor value={entry.code} readonly height={height(entry.code)} label={`Snippet ${i + 1}: ${entry.description}`} />
							</section>
						{/each}
					</Card.Content>
				{/if}
			</Card.Root>

			{#if d.tasks.length}
				<Card.Root>
					<Card.Header><Card.Title>Tasks it started</Card.Title></Card.Header>
					<Card.Content><DataTable label="tasks it started" data={d.tasks} columns={taskColumns({ owner: false, rows: d.tasks })} href={(t) => `/tasks/${t.id}`} /></Card.Content>
				</Card.Root>
			{/if}
		</div>

		<Card.Root class="h-fit lg:sticky lg:top-20">
			<Card.Content>
				<dl class="grid gap-4 text-sm">
					<div class="grid gap-1">
						<dt class="text-xs text-muted-foreground">{d.task_id ? "Ran as" : "Given by"}</dt>
						<dd><UserCell {...d.by} /></dd>
					</div>
					{#if d.task_id}
						<div class="grid gap-1">
							<dt class="text-xs text-muted-foreground">Issued by</dt>
							<dd>
								Task <EntityLink kind="task" id={d.task_id} />
								<span class="text-xs text-muted-foreground">· its code wrote the text; it ran with {d.by.name ?? d.by.id}'s powers</span>
							</dd>
						</div>
					{/if}
					<div class="grid gap-1">
						<dt class="text-xs text-muted-foreground">When</dt>
						<dd><RelativeTime at={d.at} /> <span class="text-xs text-muted-foreground">· {new Date(d.at).toLocaleString()}</span></dd>
					</div>
					{#if d.message}
						<div class="grid gap-1">
							<dt class="text-xs text-muted-foreground">Where</dt>
							<dd class="flex items-center gap-1.5">
								{#if d.message.is_dm}<MessageCircle class="size-4 text-muted-foreground" /> A DM to Herald{:else}<Hash class="size-4 text-muted-foreground" /> A mention in {#if d.message.channelName}#{d.message.channelName}{:else}<span class="font-mono text-xs">{d.message.channel_id}</span>{/if}{/if}
							</dd>
						</div>
					{:else if d.channelName}
						<!-- No message logged: where it was given, by its channel. -->
						<div class="grid gap-1">
							<dt class="text-xs text-muted-foreground">Where</dt>
							<dd>#{d.channelName}</dd>
						</div>
					{/if}
					<div class="grid gap-1">
						<dt class="text-xs text-muted-foreground">Cost</dt>
						<dd class="tabular-nums">{usd(d.cost)} <span class="text-xs text-muted-foreground">· its turns and its ctx.ai calls</span></dd>
					</div>
					{#if d.tasks.length}
						<div class="grid gap-1">
							<dt class="text-xs text-muted-foreground">Tasks started</dt>
							<dd>{d.tasks.length}</dd>
						</div>
					{/if}
				</dl>
			</Card.Content>
		</Card.Root>
	</div>
{/if}
