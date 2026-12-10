<script lang="ts">
	import type { CodeProblem } from "$api";
	import { cn } from "#lib/utils.js";

	/** What Herald found wrong with some code Claude wrote, a line each (with where, when it knows); nothing when there's nothing. */
	let { problems, label, class: className }: { problems: CodeProblem[]; /** What code, for screen readers. */ label: string; class?: string } = $props();
</script>

{#if problems.length}
	<ul class={cn("text-destructive", className)} aria-label={label}>
		{#each problems as p, i (i)}<li>{p.line ? `Line ${p.line}: ` : ""}{p.message}</li>{/each}
	</ul>
{/if}
