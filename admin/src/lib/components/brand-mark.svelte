<script lang="ts">
	import favicon from "#lib/assets/favicon.svg";
	import { cn } from "#lib/utils.js";

	/** Herald's mark: the favicon itself, so the tab and the sidebar always match. */
	let { class: className }: { class?: string } = $props();
</script>

<img src={favicon} alt="" class={cn("size-8 shrink-0 rounded-lg shadow-sm", className)} />
