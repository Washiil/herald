<script lang="ts">
	import { useQueryClient } from "@tanstack/svelte-query";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { logout, session } from "#lib/session.ts";

	/** What a signed-in user sees with no server to open: why, and signing out. Laid out as the login page is. */
	const client = useQueryClient();
</script>

<svelte:head><title>No servers · Herald</title></svelte:head>

<div class="flex min-h-svh flex-col items-center justify-center gap-6 p-6">
	<div class="flex items-center gap-2.5">
		<BrandMark class="size-8 rounded-lg ring-1 ring-border" />
		<p class="text-lg font-semibold tracking-tight">Herald</p>
	</div>
	<Card.Root class="w-full max-w-sm [--card-spacing:--spacing(6)]">
		<Card.Header>
			<Card.Title class="text-base">No servers to open</Card.Title>
			<Card.Description>
				{#if session.isMonarch}
					Herald isn't in any server yet, or Discord hasn't sent them. Invite it to one, then reload this page.
				{:else}
					You're not in the court of any server Herald runs in. The monarch appoints courtiers, and you must still be a member
					of the server.
				{/if}
			</Card.Description>
		</Card.Header>
		<Card.Content class="grid gap-2">
			{#if session.user}<p class="text-xs text-muted-foreground">Signed in as {session.user.name}.</p>{/if}
			<Button variant="outline" onclick={() => logout(client)}>Sign out</Button>
		</Card.Content>
	</Card.Root>
</div>
