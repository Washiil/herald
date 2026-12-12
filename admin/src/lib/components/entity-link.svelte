<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	/** A link to a decree or task page, written the same way everywhere. */
	type Kind = "decree" | "task";
	const PATHS: Record<Kind, (id: string | number) => string> = {
		decree: (id) => `/decrees/${id}`,
		task: (id) => `/tasks/${id}`,
	};
	const LABELS: Record<Kind, (id: string | number) => string> = {
		decree: (id) => `#${id}`,
		task: (id) => String(id),
	};

	let { kind, id, label }: { kind: Kind; id: string | number; label?: string } = $props();
</script>

<a class="font-mono text-xs underline-offset-2 hover:underline" href={scopedPath(PATHS[kind](id))}>{label ?? LABELS[kind](id)}</a>
