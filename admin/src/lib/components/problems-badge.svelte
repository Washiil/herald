<script lang="ts">
	import type { CodeProblem } from "$api";
	import { Badge } from "#lib/components/ui/badge/index.js";

	/** How many problems Herald found in the code being edited; nothing when there are none. */
	let { problems }: { problems: CodeProblem[] } = $props();
</script>

{#if problems.length}<Badge variant="destructive">{problems.length} problem{problems.length === 1 ? "" : "s"}</Badge>{/if}
