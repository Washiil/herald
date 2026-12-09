<script lang="ts">
	import RotateCw from "@lucide/svelte/icons/rotate-cw";
	import { Button } from "#lib/components/ui/button/index.js";
	import { cn } from "#lib/utils.js";

	/** Why `what` couldn't be loaded, in place of it, with a way to try again (`retry`, a query's refetch). */
	let { what, error, retry, class: className }: { what: string; error: Error; retry?: () => unknown; class?: string } = $props();
</script>

<div class={cn("flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-destructive/25 bg-destructive/5 px-4 py-3", className)} role="alert">
	<div class="grid min-w-0 flex-1 gap-0.5">
		<span class="font-medium">Couldn't load {what}</span>
		<span class="text-xs text-muted-foreground wrap-anywhere">{error.message}</span>
	</div>
	{#if retry}<Button variant="outline" size="sm" onclick={() => retry()}><RotateCw /> Try again</Button>{/if}
</div>
