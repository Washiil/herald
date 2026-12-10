<script lang="ts">
	import type { DecreeSummary } from "$api";
	import EntityLink from "./entity-link.svelte";
	import UserCell from "./user-cell.svelte";

	/** Who a decree is by: whoever gave it, or for one a task issued (ctx.decree), who it ran as and that task. */
	let { decree }: { decree: DecreeSummary } = $props();
</script>

<span class="inline-flex min-w-0 flex-wrap items-center gap-x-1.5">
	<UserCell {...decree.by} />
	{#if decree.task_id}<span class="text-xs whitespace-nowrap text-muted-foreground">via task <EntityLink kind="task" id={decree.task_id} /></span>{/if}
</span>
