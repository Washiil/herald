<script lang="ts">
	import { type BadgeFor, toneOf } from "#lib/badges.ts";
	import { Badge } from "#lib/components/ui/badge/index.js";

	let props: BadgeFor = $props();
	const tone = $derived(toneOf(props));
</script>

<Badge variant={tone.variant}>{tone.label}</Badge>
