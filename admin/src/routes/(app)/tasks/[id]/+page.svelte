<script lang="ts">
	import { page } from "$app/state";
	import TaskEditor from "#lib/components/task-editor.svelte";

	const id = $derived(page.params.id!);
</script>

{#key id}
	<TaskEditor {id} />
{/key}
