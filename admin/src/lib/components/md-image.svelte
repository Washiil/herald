<script lang="ts">
	/** An image in Claude's answer, never loaded (it could be a tracking request): its description and address as text. */
	let { src, alt }: { src?: unknown; alt?: unknown } = $props();
</script>

<span class="text-muted-foreground">[image{alt ? `: ${String(alt)}` : ""}] {String(src ?? "")}</span>
