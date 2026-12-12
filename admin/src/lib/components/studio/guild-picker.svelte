<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import ServerMark from "#lib/components/server-mark.svelte";
	import { createQuery } from "@tanstack/svelte-query";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import { queries } from "#lib/queries.ts";

	/**
	 * Which server the Studio acts in (`guildId`, null for the home one): where a task starts.
	 * Nothing to pick, and nothing shown, while Herald is in only one.
	 */
	let { guildId, onguild }: { guildId: string | null; onguild: (id: string) => void } = $props();
	const guilds = createQuery(() => queries.guilds());
	const chosen = $derived(guilds.data?.find((g) => (guildId === null ? g.home : g.id === guildId)));
</script>

{#if guilds.data && guilds.data.length > 1}
	<DropdownMenu.Root>
		<DropdownMenu.Trigger>
			{#snippet child({ props })}
				<Button {...props} variant="ghost" size="sm" class="max-w-40 shrink-0 gap-1 px-2 text-xs text-muted-foreground" title="The server the task will run in">
					<ServerMark icon={chosen?.icon} class="size-4" /><span class="truncate">{chosen?.name ?? "Server"}</span><ChevronDown class="size-3 opacity-60" />
				</Button>
			{/snippet}
		</DropdownMenu.Trigger>
		<DropdownMenu.Content align="end" class="w-56">
			<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Start it in</DropdownMenu.Label>
			<DropdownMenu.RadioGroup value={chosen?.id ?? ""} onValueChange={(id) => id && onguild(id)}>
				{#each guilds.data as guild (guild.id)}
					<DropdownMenu.RadioItem value={guild.id}><ServerMark icon={guild.icon} class="size-5" />{guild.name}{#if guild.home}<span class="ml-auto text-xs text-muted-foreground">home</span>{/if}</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
{/if}
