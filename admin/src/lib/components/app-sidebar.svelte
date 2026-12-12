<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import Search from "@lucide/svelte/icons/search";
	import { createQuery } from "@tanstack/svelte-query";
	import { page } from "$app/state";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import OnlineStatus from "#lib/components/online-status.svelte";
	import ServerSwitcher from "#lib/components/server-switcher.svelte";
	import UserMenu from "#lib/components/user-menu.svelte";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { MOD } from "#lib/keys.ts";
	import { pageGroups, pageOf } from "#lib/nav.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import { TONE_TEXT } from "#lib/tones.ts";

	/**
	 * The panel's sidebar: Herald and whether it's online, the server it's open on, search, every page by section (as the
	 * panel's user may see them), and who's signed in. `up`: whether the server's worker runs, so there are counts to show.
	 */
	let { onsearch, onsettings, up }: { onsettings: () => void; onsearch: () => void; up: boolean } = $props();

	const current = $derived(pageOf(page.url.pathname));
	const groups = $derived(pageGroups(session.isMonarch));
	const sidebar = Sidebar.useSidebar();
	/** For the counts beside some pages; the live stream keeps it fresh. */
	const overview = createQuery(() => ({ ...queries.overview(), enabled: up }));
	const bot = createQuery(() => queries.bot());
	const close = () => sidebar.setOpenMobile(false);
</script>

<Sidebar.Root collapsible="icon">
	<Sidebar.Header class="gap-2 pb-1">
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton tooltipContent={bot.data?.name ?? "Herald"} class="pr-24 group-data-[collapsible=icon]:pr-2">
					{#snippet child({ props })}
						<a href={scopedPath("/")} {...props} onclick={close}>
							<BrandMark class="size-5! rounded-md ring-1 ring-border" />
							<span class="truncate font-semibold tracking-tight">{bot.data?.name ?? "Herald"}</span>
						</a>
					{/snippet}
				</Sidebar.MenuButton>
				<div class="absolute top-0 right-2 flex h-8 items-center group-data-[collapsible=icon]:hidden"><OnlineStatus /></div>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
		<ServerSwitcher />
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton
					variant="outline"
					tooltipContent="Search"
					class="bg-transparent text-muted-foreground shadow-[0_0_0_1px_var(--sidebar-border)] hover:text-foreground"
					onclick={() => {
						close();
						onsearch();
					}}
				>
					<Search class="size-3.5!" />
					<span class="group-data-[collapsible=icon]:hidden">Search</span>
					<kbd class="ml-auto rounded border px-1 font-mono text-[10px] text-faint group-data-[collapsible=icon]:hidden">{MOD} K</kbd>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Header>
	<Sidebar.Content class="gap-0">
		{#each groups as { group, pages } (group)}
			<Sidebar.Group class="py-1">
				<Sidebar.GroupLabel class="h-7 text-[11px] font-normal text-faint">{group}</Sidebar.GroupLabel>
				<Sidebar.GroupContent>
					<Sidebar.Menu class="gap-px">
						{#each pages as item (item.href)}
							<Sidebar.MenuItem>
								<Sidebar.MenuButton
									isActive={current === item}
									tooltipContent={item.title}
									class="h-7 text-muted-foreground hover:text-foreground data-active:text-foreground [&_svg]:size-3.5! [&_svg]:opacity-80"
								>
									{#snippet child({ props })}
										<a href={scopedPath(item.href)} {...props} onclick={close}>
											<item.icon />
											<span>{item.title}</span>
										</a>
									{/snippet}
								</Sidebar.MenuButton>
								{@const badge = up && overview.data && item.badge?.(overview.data)}
								{#if badge}
									<!-- The colour is on the count, as the badge itself takes the menu button's on hover and on the current page. -->
									<Sidebar.MenuBadge class="top-1! text-[11px]" title={`${badge.count} ${badge.title}`}><span class={TONE_TEXT[badge.tone]}>{badge.count}</span></Sidebar.MenuBadge>
								{/if}
							</Sidebar.MenuItem>
						{/each}
					</Sidebar.Menu>
				</Sidebar.GroupContent>
			</Sidebar.Group>
		{/each}
	</Sidebar.Content>
	<Sidebar.Footer class="border-t">
		<UserMenu {up} onsettings={() => { close(); onsettings(); }} />
	</Sidebar.Footer>
	<Sidebar.Rail />
</Sidebar.Root>
