<script lang="ts">
	import Pencil from "@lucide/svelte/icons/pencil";
	import X from "@lucide/svelte/icons/x";
	import type { NoteDeleted, NoteRequest, UserNote } from "$api";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import EntityLink from "#lib/components/entity-link.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";

	/**
	 * What Herald remembers about a user: each note, the most recent first, with when it was saved, who said it and the
	 * decree that saved it. The court reads them; the monarch adds, edits and deletes them (an edit counts as the monarch's
	 * words, saved then).
	 */
	let { userId, notes }: { userId: string; notes: UserNote[] } = $props();
	/** The longest note Herald keeps (NOTE_MAX_LENGTH in src/runtime/memory.ts), which it checks again. */
	const MAX_LENGTH = 200;

	let fresh = $state("");
	/** The note being edited, and its words so far. */
	let editingId = $state<number | null>(null);
	let draft = $state("");
	/** The note asked about deleting (kept while the dialog closes, so its title doesn't blank). */
	let deleting = $state<UserNote | null>(null);
	let confirming = $state(false);

	const path = (id?: number) => `/api/users/${userId}/notes${id === undefined ? "" : `/${id}`}`;
	const add = action({
		run: (text: string) => api.send<UserNote>("POST", path(), { text } satisfies NoteRequest),
		affects: ["users"],
		done: (n) => `Saved note #${n.id}.`,
	});
	const edit = action({
		run: ({ id, text }: { id: number; text: string }) => api.send<UserNote>("PUT", path(id), { text } satisfies NoteRequest),
		affects: ["users"],
		done: (n) => `Saved note #${n.id}.`,
	});
	const remove = action({
		run: (n: UserNote) => api.send<NoteDeleted>("DELETE", path(n.id)),
		affects: ["users"],
		done: (_deleted, n) => `Deleted note #${n.id}.`,
	});

	function startEditing(note: UserNote) {
		editingId = note.id;
		draft = note.text;
	}

	function submitNew(event: SubmitEvent) {
		event.preventDefault();
		add.mutate(fresh.trim(), { onSuccess: () => (fresh = "") });
	}

	function submitEdit(event: SubmitEvent) {
		event.preventDefault();
		if (editingId === null) return;
		edit.mutate({ id: editingId, text: draft.trim() }, { onSuccess: () => (editingId = null) });
	}
</script>

<div class="grid gap-3">
	<MonarchOnly>
		<form class="flex gap-2" onsubmit={submitNew}>
			<Input
				class="min-w-0 flex-1"
				maxlength={MAX_LENGTH}
				placeholder="Something to remember about them, e.g. Likes to be called Cap."
				aria-label="New note"
				bind:value={fresh}
			/>
			<Button type="submit" variant="outline" disabled={add.isPending || !fresh.trim()}>Remember</Button>
		</form>
	</MonarchOnly>

	{#if !notes.length}
		<p class="text-sm text-muted-foreground">
			Herald remembers nothing about them yet. A note is saved when they tell Herald something worth keeping about themselves.
		</p>
	{:else}
		<ul class="divide-y rounded-lg border bg-card">
			{#each notes as note (note.id)}
				<li class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-sm">
					{#if editingId === note.id}
						<form class="flex w-full gap-2" onsubmit={submitEdit}>
							<Input class="min-w-0 flex-1" maxlength={MAX_LENGTH} aria-label={`Note #${note.id}`} bind:value={draft} />
							<Button type="submit" size="sm" disabled={edit.isPending || !draft.trim()}>Save</Button>
							<Button type="button" size="sm" variant="ghost" onclick={() => (editingId = null)}>Cancel</Button>
						</form>
					{:else}
						<span class="min-w-0 break-words">{note.text}</span>
						<span class="text-xs text-muted-foreground">
							#{note.id} · saved <RelativeTime at={note.at} /> by {note.by.name ?? note.by.id}{#if note.commandId !== null}
								· in <EntityLink kind="decree" id={note.commandId} />{/if}
						</span>
						<MonarchOnly>
							<span class="ml-auto flex gap-1">
								<Button
									size="icon-sm"
									variant="ghost"
									onclick={() => startEditing(note)}
									aria-label={`Edit note #${note.id}`}
									title="Edit"><Pencil /></Button
								>
								<Button
									size="icon-sm"
									variant="ghost"
									disabled={remove.isPending}
									onclick={() => {
										deleting = note;
										confirming = true;
									}}
									aria-label={`Delete note #${note.id}`}
									title="Delete"><X /></Button
								>
							</span>
						</MonarchOnly>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<ConfirmDialog
	bind:open={confirming}
	title={`Delete note #${deleting?.id ?? ""}?`}
	description={`Herald forgets “${deleting?.text ?? ""}” for good.`}
	confirm="Delete"
	onconfirm={() => deleting && remove.mutate(deleting)}
/>
