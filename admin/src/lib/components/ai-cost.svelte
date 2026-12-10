<script lang="ts">
	import type { AiSpend } from "$api";
	import { usd } from "#lib/format.ts";
	import { cn } from "#lib/utils.js";

	/** What one AI request cost. */
	let { spend, class: className }: { spend: AiSpend; class?: string } = $props();
</script>

<p class={cn("text-xs text-muted-foreground", className)}>{usd(spend.cost)} · {spend.calls} Claude call{spend.calls === 1 ? "" : "s"}</p>
