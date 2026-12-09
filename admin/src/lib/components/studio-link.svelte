<script lang="ts">
	import CodeXml from "@lucide/svelte/icons/code-xml";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import { Button } from "#lib/components/ui/button/index.js";

	/** Opens a task or order in the Studio (its latest session, or a new one from its code): an icon in a row of a list. The monarch's alone. */
	let { kind, id }: { kind: "task" | "order"; id: string } = $props();
</script>

<MonarchOnly>
	<Button variant="ghost" size="icon-sm" href={`/studio?${kind}=${encodeURIComponent(id)}`} aria-label={`Open ${id} in the Studio`} title="Work on it with Claude, in the Studio">
		<CodeXml />
	</Button>
</MonarchOnly>
