<script lang="ts">
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import Search from "@lucide/svelte/icons/search";
	import { createQuery, useQueryClient } from "@tanstack/svelte-query";
	import { afterNavigate, replaceState } from "$app/navigation";
	import { page } from "$app/state";
	import ProfileDialog from "#lib/components/settings/profile-dialog.svelte";
	import type { ProfileTab } from "#lib/settings.ts";
	import AppSidebar from "#lib/components/app-sidebar.svelte";
	import CommandPalette from "#lib/components/command-palette.svelte";
	import NoServers from "#lib/components/no-servers.svelte";
	import OnlineStatus from "#lib/components/online-status.svelte";
	import ServerDown from "#lib/components/server-down.svelte";
	import { Badge } from "#lib/components/ui/badge/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Separator } from "#lib/components/ui/separator/index.js";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import ViewingAs from "#lib/components/viewing-as.svelte";
	import { crumb } from "#lib/crumb.svelte.ts";
	import { guildId, isScoped, localPath, openStatus, scopedPath } from "#lib/guild.ts";
	import { live } from "#lib/live.svelte.ts";
	import { LAYOUTS, pageOf } from "#lib/nav.ts";
	import { COURTIER_PANEL } from "#lib/people.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import type { LayoutProps } from "./$types";

	let { children, data }: LayoutProps = $props();

	// Programmatic navigation can also use local paths. Keep the current server in the address bar.
	afterNavigate(({ to }) => {
		if (!to?.route.id?.startsWith("/(app)") || !guildId || isScoped(to.url.pathname)) return;
		const { pathname, search, hash } = to.url;
		replaceState(`${scopedPath(pathname)}${search}${hash}`, page.state);
	});

	const client = useQueryClient();
	const current = $derived(pageOf(page.url.pathname));
	/** On a page under a section (/decrees/197), the section links back and the page's own name follows. */
	const detail = $derived(current && localPath(page.url.pathname) !== current.href ? (crumb.label ?? decodeURIComponent(page.url.pathname.split("/").at(-1)!)) : null);
	const frame = $derived(LAYOUTS[current?.layout ?? "page"]);
	let searching = $state(false);
	let profile = $state<ProfileTab | null>(null);

	/** The open server's worker, as the list of servers (polled) last said: its pages need it running, but for the Guilds page, which is the host's. */
	const fleet = createQuery(() => ({ ...queries.fleet(), enabled: !!data.guild }));
	const server = $derived(fleet.data?.find((s) => s.id === guildId) ?? data.guild);
	const status = $derived(openStatus(fleet.data, data.guild));
	const up = $derived(status === "running");
	/** What the worker is doing while it isn't running; null while it is. */
	const down = $derived(status === "running" ? null : (status ?? "unavailable"));

	$effect(() => {
		if (!up) return;
		live.connect(client);
		return () => live.close(); // the worker stopped, or leaving for the login page (a 401, a logout): a fresh stream after
	});
</script>

<svelte:head>
	<!-- (A detail named like its section, as the Studio's is on a phone, isn't said twice.) -->
	<title>{[...new Set([detail, current?.title, server?.name, "Herald"].filter(Boolean))].join(" · ")}</title>
</svelte:head>

{#if !server}
	<NoServers />
{:else}
	<Sidebar.Provider>
		<AppSidebar {up} onsettings={() => (profile = "account")} onsearch={() => (searching = true)} />
		<Sidebar.Inset class="min-w-0">
			<header class="sticky top-0 z-20 flex h-12 shrink-0 items-center gap-2 border-b bg-background/85 px-3 backdrop-blur md:px-5">
				<Sidebar.Trigger class="-ml-1 text-muted-foreground" />
				<Separator orientation="vertical" class="mr-1 data-[orientation=vertical]:h-4" />
				<nav aria-label="Breadcrumb" class="flex min-w-0 items-center gap-1 text-sm">
					{#if detail && current}
						<a href={scopedPath(current.href)} class="hidden text-muted-foreground hover:text-foreground sm:inline">{current.title}</a>
						<ChevronRight class="hidden size-3.5 shrink-0 text-faint sm:inline" />
						<span class="truncate font-medium">{detail}</span>
					{:else}
						<span class="truncate font-medium">{current?.title ?? "Not found"}</span>
					{/if}
				</nav>
				{#if session.user && !session.isMonarch}
					<!-- As the courtier sees it, viewed as one too (the pill says whose panel it is), but for a phone's room. -->
					<Badge variant="outline" class={session.viewingAs ? "hidden sm:inline-flex" : undefined} title={`You're signed in as a courtier. ${COURTIER_PANEL}`}>Your own tasks</Badge>
				{/if}
				<div class="ml-auto flex min-w-0 items-center gap-2">
					{#if session.viewingAs}<ViewingAs />{/if}
					<!-- The sidebar has Herald's status and search; on a phone, where it's tucked away, they're here too. -->
					<div class="md:hidden"><OnlineStatus /></div>
					<Button variant="ghost" size="icon-sm" class="text-muted-foreground md:hidden" onclick={() => (searching = true)} aria-label="Search pages and actions">
						<Search />
					</Button>
				</div>
			</header>
			<div class={frame}>
				{#if down && current?.href !== "/guilds"}
					<ServerDown {server} status={down} />
				{:else}
					{@render children()}
				{/if}
			</div>
		</Sidebar.Inset>
	</Sidebar.Provider>
	<CommandPalette {up} bind:open={searching} onsettings={(tab) => (profile = tab)} />
	<ProfileDialog bind:tab={profile} />
{/if}
