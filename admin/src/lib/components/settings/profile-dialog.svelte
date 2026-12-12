<script lang="ts">
	import * as Dialog from "#lib/components/ui/dialog/index.js";
	import * as Tabs from "#lib/components/ui/tabs/index.js";
	import { PROFILE_SECTIONS, type ProfileTab } from "#lib/settings.ts";
	import { PROFILE_BODIES } from "./sections.ts";

	let { tab = $bindable(null) }: { tab: ProfileTab | null } = $props();
</script>

<Dialog.Root open={tab !== null} onOpenChange={(open) => { if (!open) tab = null; }}>
	<Dialog.Content class="max-h-[90svh] overflow-y-auto sm:max-w-xl sm:p-6">
		<Dialog.Header class="pr-8">
			<Dialog.Title>Account & bot settings</Dialog.Title>
			<Dialog.Description>Your account, this browser’s theme and Herald’s status across servers.</Dialog.Description>
		</Dialog.Header>
		<Tabs.Root value={tab ?? "account"} onValueChange={(value) => (tab = value as ProfileTab)} class="min-w-0 gap-4">
			<Tabs.List class="w-full" aria-label="Account and bot settings">
				{#each PROFILE_SECTIONS as section (section.id)}
					<Tabs.Trigger value={section.id} class="px-1 text-xs sm:text-sm">{section.title}</Tabs.Trigger>
				{/each}
			</Tabs.List>
			{#each PROFILE_SECTIONS as section (section.id)}
				{@const Body = PROFILE_BODIES[section.id]}
				<Tabs.Content value={section.id} class="grid gap-5"><Body /></Tabs.Content>
			{/each}
		</Tabs.Root>
	</Dialog.Content>
</Dialog.Root>
