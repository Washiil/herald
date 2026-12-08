<script lang="ts">
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";

	let { error }: { error: string | undefined } = $props();
</script>

{#if error}<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>{/if}
