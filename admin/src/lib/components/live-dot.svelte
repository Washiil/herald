<script lang="ts">
	import { live } from "#lib/live.svelte.ts";
</script>

<span class="flex items-center gap-1.5 text-xs text-muted-foreground" role="status" aria-live="polite">
	<span class={["size-2 rounded-full", live.connected ? "bg-emerald-500" : "bg-muted-foreground/40"]}></span>
	{live.connected ? "Live" : "Reconnecting…"}
</span>
