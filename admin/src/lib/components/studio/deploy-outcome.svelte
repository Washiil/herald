<script lang="ts">
	import MessageSquareShare from "@lucide/svelte/icons/message-square-share";
	import X from "@lucide/svelte/icons/x";
	import { Alert, AlertDescription, AlertTitle } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import type { DeployOutcome } from "#lib/studio/deploy.ts";

	/** How the last start, update or save went, at the top of the Run pane: dismissable, and a failure can go to the chat (`onsend`). */
	let { outcome, ondismiss, onsend }: { outcome: DeployOutcome; ondismiss: () => void; onsend: (error: string) => void } = $props();
	const TONE = { success: "border-success/30", info: "", warning: "border-warning/40", danger: "border-destructive/40" } as const;
</script>

<Alert class={TONE[outcome.tone]}>
	<AlertTitle class="pr-6">{outcome.title}</AlertTitle>
	{#if outcome.detail}<AlertDescription><pre class="max-h-40 overflow-auto text-xs whitespace-pre-wrap wrap-anywhere">{outcome.detail}</pre></AlertDescription>{/if}
	{#if outcome.error}
		{@const error = outcome.error}
		<div class="mt-1">
			<Button size="xs" variant="ghost" onclick={() => onsend(error)} title="Ask Claude about this in the chat"><MessageSquareShare /> Send to chat</Button>
		</div>
	{/if}
	<Button size="icon-xs" variant="ghost" class="absolute top-2 right-2" onclick={ondismiss} aria-label="Dismiss"><X /></Button>
</Alert>
