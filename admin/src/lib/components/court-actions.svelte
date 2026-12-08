<script lang="ts">
	import type { AppointRequest, CourtChange, UserDetail } from "$api";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";

	/** Appointing or dismissing a courtier; the monarch is neither. */
	let { user }: { user: UserDetail } = $props();

	let naming = $state(false);
	let dismissing = $state(false);
	let name = $state("");

	const appoint = action({
		run: (courtName: string) => api.send<CourtChange>("POST", `/api/users/${user.id}/court`, { name: courtName } satisfies AppointRequest),
		affects: ["users"],
		done: (change, courtName) => (change.changed ? `${courtName} joins the court.` : `Renamed them ${courtName}.`),
	});
	const dismiss = action({
		run: () => api.send<CourtChange>("DELETE", `/api/users/${user.id}/court`),
		affects: ["users", "tasks"],
		done: (change) => `Removed from the court${change.cancelledTasks ? `, and cancelled ${change.cancelledTasks} task(s)` : ""}.`,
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
		<Button onclick={openNaming}>Add to the court</Button>
	{:else if user.role === "courtier"}
		<Button variant="outline" onclick={openNaming}>Rename</Button>
		<Button variant="destructive" disabled={dismiss.isPending} onclick={() => (dismissing = true)}>Remove from the court</Button>
	{/if}

	<Dialog.Root bind:open={naming}>
		<Dialog.Content>
			<form class="grid gap-4" onsubmit={submit}>
				<Dialog.Header>
					<Dialog.Title>{user.role === "courtier" ? "Rename courtier" : "Add to the court"}</Dialog.Title>
					<Dialog.Description>The name Herald calls them by in the court list.</Dialog.Description>
				</Dialog.Header>
				<div class="grid gap-2">
					<Label for="court-name">Name</Label>
					<Input id="court-name" required maxlength={100} bind:value={name} />
				</div>
				<Dialog.Footer>
					<Button type="submit" disabled={appoint.isPending || !name.trim()}>{user.role === "courtier" ? "Rename" : "Appoint"}</Button>
				</Dialog.Footer>
			</form>
		</Dialog.Content>
	</Dialog.Root>

	<ConfirmDialog
		bind:open={dismissing}
		title={`Remove ${user.name ?? user.id} from the court?`}
		description={user.activeTasks
			? `Their ${user.activeTasks} active task(s) will be cancelled, and they lose a courtier's powers.`
			: "They lose a courtier's powers. They have no active tasks."}
		confirm="Remove"
		onconfirm={() => dismiss.mutate(undefined)}
	/>
</MonarchOnly>
