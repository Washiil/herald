<script lang="ts">
	import RotateCw from "@lucide/svelte/icons/rotate-cw";
	import Square from "@lucide/svelte/icons/square";
	import type { TaskCancelled, TaskEditResponse, TaskSummary } from "$api";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import CanChange from "#lib/components/can-change.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";

	/** Restart and cancel for an active task, for whoever may change it: icons in a table row, or `labelled` buttons on the task's page. */
	let { task, labelled = false }: { task: TaskSummary; labelled?: boolean } = $props();
	let cancelling = $state(false);

	const restart = action({
		run: () => api.send<TaskEditResponse>("POST", `/api/tasks/${task.id}/restart`),
		affects: ["tasks"],
		done: (r) => (r.rolledBack ? `Task ${task.id}'s setup failed; its previous run goes on.` : `Task ${task.id} restarted.`),
	});
	const cancel = action({
		run: () => api.send<TaskCancelled>("POST", `/api/tasks/${task.id}/cancel`),
		affects: ["tasks", "users"],
		done: () => `Task ${task.id} cancelled.`,
	});
</script>

<CanChange {task}>
	{#if task.status === "active"}
		<span class="flex gap-1">
			<Button
				size={labelled ? "default" : "icon-sm"}
				variant={labelled ? (task.failures ? "default" : "outline") : "ghost"}
				disabled={!task.running || restart.isPending}
				onclick={() => restart.mutate(undefined)}
				aria-label={`Restart task ${task.id}`}
				title={task.running ? "Run its setup again, keeping its state" : "It isn't running (safe mode?), so it can't restart"}
			>
				<RotateCw />{#if labelled}Restart{/if}
			</Button>
			<Button
				size={labelled ? "default" : "icon-sm"}
				variant={labelled ? "destructive" : "ghost"}
				class={labelled ? undefined : "text-destructive hover:bg-destructive/10 hover:text-destructive"}
				disabled={cancel.isPending}
				onclick={() => (cancelling = true)}
				aria-label={`Cancel task ${task.id}`}
				title="Stop it for good"
			>
				<Square />{#if labelled}Cancel task{/if}
			</Button>
		</span>
		<ConfirmDialog
			bind:open={cancelling}
			title={`Cancel task ${task.id}?`}
			description={`“${task.description}” stops for good: its listeners and timers are removed and it won't come back after a restart.`}
			confirm="Cancel the task"
			dismiss="Keep it"
			onconfirm={() => cancel.mutate(undefined)}
		/>
	{/if}
</CanChange>
