<script lang="ts">
	import Pencil from "@lucide/svelte/icons/pencil";
	import UserMinus from "@lucide/svelte/icons/user-minus";
	import UserPlus from "@lucide/svelte/icons/user-plus";
	import type { AppointRequest, CourtChange, UserSummary } from "$api";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";

	/** Appointing or dismissing a courtier (the monarch is neither); `compact` for a row of a list. */
	let { user, compact = false }: { user: Pick<UserSummary, "id" | "name" | "role" | "activeTasks">; compact?: boolean } = $props();

	let naming = $state(false);
	let dismissing = $state(false);
	let name = $state("");
	const who = $derived(user.name ?? user.id);

	const appoint = action({
		run: (courtName: string) => api.send<CourtChange>("POST", `/api/users/${user.id}/court`, { name: courtName } satisfies AppointRequest),
		affects: ["users", "overview"],
		done: (change, courtName) => (change.changed ? `${courtName} joins the court.` : `Renamed them ${courtName}.`),
	});
	const dismiss = action({
		run: () => api.send<CourtChange>("DELETE", `/api/users/${user.id}/court`),
		affects: ["users", "tasks", "overview"],
		done: (change) => `${who} left the court${change.cancelledTasks ? `, and ${change.cancelledTasks} of their tasks were cancelled` : ""}.`,
	});

	function openNaming() {
		name = user.name ?? "";
		naming = true;
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		appoint.mutate(name.trim(), { onSuccess: () => (naming = false) });
	}
</script>

<MonarchOnly>
	{#if user.role === "stranger"}
		<Button size={compact ? "sm" : "default"} onclick={openNaming}><UserPlus /> Appoint to the court</Button>
	{:else if user.role === "courtier"}
		{#if compact}
			<Button size="icon-sm" variant="ghost" onclick={openNaming} aria-label={`Rename ${who}`} title="Rename"><Pencil /></Button>
			<Button
				size="icon-sm"
				variant="ghost"
				class="text-destructive hover:bg-destructive/10 hover:text-destructive"
				disabled={dismiss.isPending}
				onclick={() => (dismissing = true)}
				aria-label={`Remove ${who} from the court`}
				title="Remove from the court"><UserMinus /></Button
			>
		{:else}
			<Button variant="outline" onclick={openNaming}><Pencil /> Rename</Button>
			<Button variant="destructive" disabled={dismiss.isPending} onclick={() => (dismissing = true)}><UserMinus /> Remove from the court</Button>
		{/if}
	{/if}

	<Dialog.Root bind:open={naming}>
		<Dialog.Content>
			<form class="grid gap-4" onsubmit={submit}>
				<Dialog.Header>
					<Dialog.Title>{user.role === "courtier" ? `Rename ${who}` : `Appoint ${who} to the court`}</Dialog.Title>
					<Dialog.Description>The name Herald calls them by in the court list.</Dialog.Description>
				</Dialog.Header>
				<div class="grid gap-2">
					<Label for={`court-name-${user.id}`}>Name</Label>
					<Input id={`court-name-${user.id}`} required maxlength={100} bind:value={name} />
				</div>
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={() => (naming = false)}>Cancel</Button>
					<Button type="submit" disabled={appoint.isPending || !name.trim()}>{user.role === "courtier" ? "Rename" : "Appoint"}</Button>
				</Dialog.Footer>
			</form>
		</Dialog.Content>
	</Dialog.Root>

	<ConfirmDialog
		bind:open={dismissing}
		title={`Remove ${who} from the court?`}
		description={user.activeTasks
			? `Their ${user.activeTasks} active task${user.activeTasks === 1 ? "" : "s"} will be cancelled, and they lose a courtier's powers.`
			: "They lose a courtier's powers. They have no active tasks."}
		confirm="Remove"
		onconfirm={() => dismiss.mutate(undefined)}
	/>
</MonarchOnly>
