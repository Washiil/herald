<script lang="ts">
	import { goto } from "$app/navigation";
	import * as Command from "#lib/components/ui/command/index.js";
	import { pagesFor } from "#lib/nav.ts";
	import { session } from "#lib/session.ts";

	let open = $state(false);

	function onkeydown(event: KeyboardEvent) {
		if (event.key !== "k" || !(event.metaKey || event.ctrlKey)) return;
		event.preventDefault();
		open = !open;
	}

	function go(href: string) {
		open = false;
		void goto(href);
	}
</script>

<svelte:document {onkeydown} />

<Command.Dialog bind:open title="Go to" description="Jump to a page of the panel">
	<Command.Input placeholder="Go to…" />
	<Command.List>
		<Command.Empty>Nothing matches.</Command.Empty>
		<Command.Group heading="Pages">
			{#each pagesFor(session.isMonarch) as item (item.href)}
				<Command.Item value={item.title} onSelect={() => go(item.href)}>
					<item.icon />
					<span>{item.title}</span>
				</Command.Item>
			{/each}
		</Command.Group>
	</Command.List>
</Command.Dialog>
