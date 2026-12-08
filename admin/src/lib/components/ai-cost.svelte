<script lang="ts">
	import type { AiSpend } from "$api";
	import { usd } from "#lib/format.ts";

	/** What one AI request cost. */
	let { spend }: { spend: AiSpend } = $props();
</script>

<p class="text-xs text-muted-foreground">{usd(spend.cost)} · {spend.calls} Claude call{spend.calls === 1 ? "" : "s"}</p>
