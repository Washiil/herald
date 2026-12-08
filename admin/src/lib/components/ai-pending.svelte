<script lang="ts">
	import LoaderCircle from "@lucide/svelte/icons/loader-circle";
	import { Button } from "#lib/components/ui/button/index.js";
	/** "Thinking… 12s" with a way out, while an AI request runs. */
	let { request, what = "Thinking" }: { request: { pending: boolean; seconds: number; cancel(): void }; what?: string } = $props();
</script>

{#if request.pending}
	<div class="flex items-center gap-3 text-sm text-muted-foreground" role="status" aria-live="polite">
		<LoaderCircle class="size-4 animate-spin" />
		<span>{what}… {request.seconds}s</span>
		<Button size="sm" variant="ghost" onclick={() => request.cancel()}>Cancel</Button>
	</div>
{/if}
