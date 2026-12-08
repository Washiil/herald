<script lang="ts">
	import { page } from "$app/state";
	import OrderEditor from "#lib/components/order-editor.svelte";

	const name = $derived(page.params.name!);
</script>

{#key name}
	<OrderEditor {name} />
{/key}
