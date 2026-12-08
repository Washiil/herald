<script lang="ts">
	/** A link to a decree, task, user or order page, written the same way everywhere. */
	type Kind = "decree" | "task" | "user" | "order";
	const PATHS: Record<Kind, (id: string | number) => string> = {
		decree: (id) => `/decrees/${id}`,
		task: (id) => `/tasks/${id}`,
		user: (id) => `/users/${id}`,
		order: (id) => `/orders/${id}`,
	};
	const LABELS: Record<Kind, (id: string | number) => string> = {
		decree: (id) => `#${id}`,
		task: (id) => String(id),
		user: (id) => String(id),
		order: (id) => String(id),
	};

	let { kind, id, label }: { kind: Kind; id: string | number; label?: string } = $props();
</script>

<a class="font-mono text-xs underline-offset-2 hover:underline" href={PATHS[kind](id)}>{label ?? LABELS[kind](id)}</a>
