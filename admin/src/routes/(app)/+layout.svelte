<script lang="ts">
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Search from "@lucide/svelte/icons/search";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import AppSidebar from "#lib/components/app-sidebar.svelte";
	import CommandPalette from "#lib/components/command-palette.svelte";
	import LiveDot from "#lib/components/live-dot.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Separator } from "#lib/components/ui/separator/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { crumb } from "#lib/crumb.svelte.ts";
	import { live } from "#lib/live.svelte.ts";
	import { LAYOUTS, pageOf } from "#lib/nav.ts";
	import { session } from "#lib/session.ts";
	import type { LayoutProps } from "./$types";

	let { children }: LayoutProps = $props();
	const client = useQueryClient();
	const current = $derived(pageOf(page.url.pathname));
	/** On a page under a section (/decrees/197), the section links back and the page's own name follows. */
	const detail = $derived(current && page.url.pathname !== current.href ? (crumb.label ?? decodeURIComponent(page.url.pathname.split("/").at(-1)!)) : null);
	/** A courtier on a page only the monarch may use is told so, in an ordinary page. */
	const refused = $derived(!!current?.monarchOnly && !session.isMonarch);
	const frame = $derived(LAYOUTS[(!refused && current?.layout) || "page"]);
	let searching = $state(false);
	const isMac = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform);

	$effect(() => {
		live.connect(client);
		return () => live.close(); // leaving for the login page (a 401, a logout): a fresh stream after signing in
	});
</script>

<svelte:head>
	<!-- (A detail named like its section, as the Studio's is on a phone, isn't said twice.) -->
	<title>{[...new Set([detail, current?.title, "Herald"].filter(Boolean))].join(" · ")}</title>
</svelte:head>

<Sidebar.Provider>
	<AppSidebar />
	<Sidebar.Inset class="min-w-0">
		<header class="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur md:px-4">
			<Sidebar.Trigger class="-ml-1" />
			<Separator orientation="vertical" class="mr-1 data-[orientation=vertical]:h-4" />
			<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-1 text-sm">
				{#if detail && current}
					<a href={current.href} class="hidden text-muted-foreground hover:text-foreground sm:inline">{current.title}</a>
					<ChevronRight class="hidden size-3.5 shrink-0 text-muted-foreground/60 sm:inline" />
					<span class="truncate font-medium">{detail}</span>
				{:else}
					<span class="truncate font-medium">{current?.title ?? "Herald"}</span>
				{/if}
			</nav>
			{#if session.user && !session.isMonarch}
				<Badge variant="secondary" title="You're signed in as a courtier: you can see everything here, but only the monarch can change anything.">
					Read-only
				</Badge>
			{/if}
			<div class="ml-auto flex items-center gap-2">
				<button
					type="button"
					class="flex h-8 items-center gap-2 rounded-md border bg-muted/40 px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:w-56"
					onclick={() => (searching = true)}
					aria-label="Search pages and actions"
				>
					<Search class="size-4" />
					<span class="hidden sm:inline">Search…</span>
					<kbd class="ml-auto hidden rounded border bg-background px-1.5 font-mono text-[10px] sm:inline">{isMac ? "⌘" : "Ctrl"} K</kbd>
				</button>
				<LiveDot />
			</div>
		</header>
		<div class={frame}>
			{#if refused && current}
				<Alert class="max-w-xl"><AlertDescription>Only the monarch can use {current.title}.</AlertDescription></Alert>
			{:else}
				{@render children()}
			{/if}
		</div>
	</Sidebar.Inset>
</Sidebar.Provider>
<CommandPalette bind:open={searching} />
