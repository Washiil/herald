<script lang="ts">
	import { useQueryClient } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import AppSidebar from "#lib/components/app-sidebar.svelte";
	import CommandPalette from "#lib/components/command-palette.svelte";
	import LiveDot from "#lib/components/live-dot.svelte";
	import ModeToggle from "#lib/components/mode-toggle.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Separator } from "#lib/components/ui/separator/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { live } from "#lib/live.svelte.ts";
	import { pageOf } from "#lib/nav.ts";
	import { session } from "#lib/session.ts";
	import type { LayoutProps } from "./$types";

	let { children }: LayoutProps = $props();
	const client = useQueryClient();
	const current = $derived(pageOf(page.url.pathname));

	$effect(() => {
		live.connect(client);
		return () => live.close(); // leaving for the login page (a 401, a logout): a fresh stream after signing in
	});
</script>

<Sidebar.Provider>
	<AppSidebar />
	<Sidebar.Inset>
		<header class="flex h-12 shrink-0 items-center gap-2 border-b px-4">
			<Sidebar.Trigger class="-ml-1" />
			<Separator orientation="vertical" class="mr-2 data-[orientation=vertical]:h-4" />
			<h1 class="text-sm font-medium">{current?.title ?? "Herald"}</h1>
			{#if session.user && !session.isMonarch}
				<Badge variant="secondary" title="You're signed in as a courtier: you can see everything here, but only the monarch can change anything.">
					Read-only
				</Badge>
			{/if}
			<div class="ml-auto flex items-center gap-3">
				<LiveDot />
				<ModeToggle />
			</div>
		</header>
		<main class="flex-1 p-4 md:p-6">
			{#if current?.monarchOnly && !session.isMonarch}
				<Alert class="max-w-xl"><AlertDescription>Only the monarch can use {current.title}.</AlertDescription></Alert>
			{:else}
				{@render children()}
			{/if}
		</main>
	</Sidebar.Inset>
</Sidebar.Provider>
<CommandPalette />
