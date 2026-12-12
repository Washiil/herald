<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import type { TaskDetail } from "$api";
	import { lookOf, TASK_STATE_HINT, taskState } from "#lib/badges.ts";
	import TaskActions from "#lib/components/task-actions.svelte";
	import { TONE_DOT } from "#lib/tones.ts";

	/** The Run pane's header line: the task's state as a dot and a word, a link to its page, and Restart and Cancel. */
	let { task }: { task: TaskDetail } = $props();
	const state = $derived(taskState(task));
	const look = $derived(lookOf({ kind: "taskState", status: state }));
</script>

<span class="flex items-center gap-1.5" title={TASK_STATE_HINT[state]}>
	<span class={["size-1.5 rounded-full", TONE_DOT[look.tone]]}></span>
	<span class="text-foreground">{look.label}</span>
</span>
<a class="font-mono text-muted-foreground hover:text-foreground hover:underline" href={scopedPath(`/tasks/${task.id}`)}>{task.id}</a>
<span class="-my-1 ml-auto [&_[data-slot=button]]:size-6"><TaskActions {task} /></span>
