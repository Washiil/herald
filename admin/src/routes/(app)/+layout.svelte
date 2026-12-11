<script lang="ts">
	import { afterNavigate, replaceState } from "$app/navigation";
	import { guildId, localPath } from "#lib/guild.ts";
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Search from "@lucide/svelte/icons/search";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import AppSidebar from "#lib/components/app-sidebar.svelte";
	import CommandPalette from "#lib/components/command-palette.svelte";
	import OnlineStatus from "#lib/components/online-status.svelte";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Separator } from "#lib/components/ui/separator/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { crumb } from "#lib/crumb.svelte.ts";
	import { live } from "#lib/live.svelte.ts";
	import { LAYOUTS, pageOf } from "#lib/nav.ts";
	import { COURTIER_PANEL } from "#lib/people.ts";
	import { session } from "#lib/session.ts";
	import type { LayoutProps } from "./$types";

	// Keep existing page links and programmatic navigation inside this document's guild.
	afterNavigate(({ to }) => {
		if (!to || !guildId) return;
		const { pathname, search, hash } = to.url;
		if (pathname.startsWith("/guilds") || pathname === "/login") return;
		const path = pathname === "/" ? "/overview" : pathname;
		replaceState(`/guilds/${guildId}${path}${search}${hash}`, page.state);
	});

	let { children }: LayoutProps = $props();
	const client = useQueryClient();
	const current = $derived(pageOf(page.url.pathname));
	/** On a page under a section (/decrees/197), the section links back and the page's own name follows. */
	const detail = $derived(current && localPath(page.url.pathname) !== current.href ? (crumb.label ?? decodeURIComponent(page.url.pathname.split("/").at(-1)!)) : null);
	const frame = $derived(LAYOUTS[current?.layout ?? "page"]);
	let searching = $state(false);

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
	<AppSidebar onsearch={() => (searching = true)} />
	<Sidebar.Inset class="min-w-0">
		<header class="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur md:px-5">
			<Sidebar.Trigger class="-ml-1 text-muted-foreground" />
			<Separator orientation="vertical" class="mr-1 data-[orientation=vertical]:h-4" />
			<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-1 text-sm">
				{#if detail && current}
					<a href={current.href} class="hidden text-muted-foreground hover:text-foreground sm:inline">{current.title}</a>
					<ChevronRight class="hidden size-3.5 shrink-0 text-faint sm:inline" />
					<span class="truncate font-medium">{detail}</span>
				{:else}
					<span class="truncate font-medium">{current?.title ?? "Not found"}</span>
				{/if}
			</nav>
			{#if session.user && !session.isMonarch}
				<Badge variant="outline" title={`You're signed in as a courtier. ${COURTIER_PANEL}`}>Your own tasks</Badge>
			{/if}
			<!-- The sidebar has Herald's status and search; on a phone, where it's tucked away, they're here too. -->
			<div class="ml-auto md:hidden"><OnlineStatus /></div>
			<Button variant="ghost" size="icon-sm" class="text-muted-foreground md:hidden" onclick={() => (searching = true)} aria-label="Search pages and actions">
				<Search />
			</Button>
		</header>
		<div class={frame}>
			{@render children()}
		</div>
	</Sidebar.Inset>
</Sidebar.Provider>
<CommandPalette bind:open={searching} />
