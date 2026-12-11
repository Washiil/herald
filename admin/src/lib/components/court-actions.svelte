<script lang="ts">
	import Eye from "@lucide/svelte/icons/eye";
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
	import { viewAs } from "#lib/switch.ts";

	/** Appointing, renaming or dismissing a courtier (the monarch is neither), and viewing the panel as one; `compact` for a row of a list. */
	let { user, compact = false }: { user: Pick<UserSummary, "id" | "name" | "role" | "activeTasks">; compact?: boolean } = $props();

	let naming = $state(false);
	let dismissing = $state(false);
	let name = $state("");
	const who = $derived(user.name ?? user.id);

	const appoint = action({
		run: (courtName: string) => api.send<CourtChange>("POST", `/api/users/${user.id}/court`, { name: courtName } satisfies AppointRequest),
		affects: ["users", "overview"],
		// Worded as court/roster.ts's courtNews words it in Discord.
		done: (change, courtName) => (change.changed ? `${courtName} is now in the court.` : `Renamed them ${courtName}.`),
	});
	const dismiss = action({
		run: () => api.send<CourtChange>("DELETE", `/api/users/${user.id}/court`),
		affects: ["users", "tasks", "overview"],
		done: (change) => `${who} is no longer in the court.${change.cancelledTasks ? ` Cancelled ${change.cancelledTasks} of their task(s).` : ""}`,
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
			<Button size="icon-sm" variant="ghost" onclick={() => viewAs(user.id)} aria-label={`View the panel as ${who}`} title="View as them, read only"><Eye /></Button>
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
			<Button variant="outline" onclick={() => viewAs(user.id)} title="See the panel as they do, read only"><Eye /> View as</Button>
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
			? `Their ${user.activeTasks} active task${user.activeTasks === 1 ? "" : "s"} will be cancelled; they can no longer command Herald, and lose any powers you granted them.`
			: "They can no longer command Herald, and lose any powers you granted them. They have no active tasks."}
		confirm="Remove"
		onconfirm={() => dismiss.mutate(undefined)}
	/>
</MonarchOnly>
