<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Server from "@lucide/svelte/icons/server";
	import { createQuery } from "@tanstack/svelte-query";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import { queries } from "#lib/queries.ts";

	/**
	 * Which server the Studio acts in (`guildId`, null for the home one): where a task starts, or an order is cast once.
	 * Nothing to pick, and nothing shown, while Herald is in only one. `label` heads the menu ("Start it in").
	 */
	let { guildId, label, onguild }: { guildId: string | null; label: string; onguild: (id: string) => void } = $props();
	const guilds = createQuery(() => queries.guilds());
	const chosen = $derived(guilds.data?.find((g) => (guildId === null ? g.home : g.id === guildId)));
</script>

{#if guilds.data && guilds.data.length > 1}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} variant="ghost" size="sm" class="max-w-40 shrink-0 gap-1 px-2 text-xs text-muted-foreground" title={label}>
					<Server class="size-3.5" /><span class="truncate">{chosen?.name ?? "Server"}</span><ChevronDown class="size-3 opacity-60" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-56">
			<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">{label}</DropdownMenu.Label>
			<DropdownMenu.RadioGroup value={chosen?.id ?? ""} onValueChange={(id) => id && onguild(id)}>
				{#each guilds.data as guild (guild.id)}
					<DropdownMenu.RadioItem value={guild.id}>{guild.name}{#if guild.home}<span class="ml-auto text-xs text-muted-foreground">home</span>{/if}</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/if}
