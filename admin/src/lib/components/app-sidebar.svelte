<script lang="ts">
	import LogOut from "@lucide/svelte/icons/log-out";
	import { useQueryClient } from "@tanstack/svelte-query";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import * as Sidebar from "#lib/components/ui/sidebar/index.js";
	import { api } from "#lib/api.ts";
	import { live } from "#lib/live.svelte.ts";
	import { BRAND, pageOf, PAGES } from "#lib/nav.ts";

	const client = useQueryClient();
	const current = $derived(pageOf(page.url.pathname));

	async function logout() {
		await api.send("POST", "/api/logout").catch(() => {});
		live.close();
		client.clear();
		await goto("/login");
	}
</script>

<Sidebar.Root collapsible="icon">
	<Sidebar.Header>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton size="lg">
					{#snippet child({ props })}
						<a href="/" {...props}>
							<BRAND class="size-5" />
							<span class="font-semibold">Herald</span>
						</a>
					{/snippet}
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Header>
	<Sidebar.Content>
		<Sidebar.Group>
			<Sidebar.GroupContent>
				<Sidebar.Menu>
					{#each PAGES as item (item.href)}
						<Sidebar.MenuItem>
							<Sidebar.MenuButton isActive={current === item} tooltipContent={item.title}>
								{#snippet child({ props })}
									<a href={item.href} {...props}>
										<item.icon />
										<span>{item.title}</span>
									</a>
								{/snippet}
							</Sidebar.MenuButton>
						</Sidebar.MenuItem>
					{/each}
				</Sidebar.Menu>
			</Sidebar.GroupContent>
		</Sidebar.Group>
	</Sidebar.Content>
	<Sidebar.Footer>
		<Sidebar.Menu>
			<Sidebar.MenuItem>
				<Sidebar.MenuButton onclick={logout} tooltipContent="Log out">
					<LogOut />
					<span>Log out</span>
				</Sidebar.MenuButton>
			</Sidebar.MenuItem>
		</Sidebar.Menu>
	</Sidebar.Footer>
	<Sidebar.Rail />
</Sidebar.Root>
