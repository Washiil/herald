<script lang="ts">
	import ChevronRight from "@lucide/svelte/icons/chevron-right";
	import TriangleAlert from "@lucide/svelte/icons/triangle-alert";
	import { createQuery, type QueryClient, useQueryClient } from "@tanstack/svelte-query";
	import type { PowerInfo, PowersChange, PowersRequest, UserSummary } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import LoadError from "#lib/components/load-error.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import * as Collapsible from "#lib/components/ui/collapsible/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { powerLabels, powersRead, withPower } from "#lib/powers.ts";
	import { keys, queries } from "#lib/queries.ts";

	/**
	 * A courtier's powers: a checkbox for each the monarch may grant (Herald's own list), each change saved at once, with
	 * what a power does and risks under its box, and what Claude is told of it a click away. The monarch's to change; the
	 * court reads them.
	 */
	let { user }: { user: Pick<UserSummary, "id" | "name" | "powers"> } = $props();

	const uid = $props.id();
	const client = useQueryClient();
	const offered = createQuery(() => queries.powers());
	const who = $derived(user.name ?? user.id);

	/**
	 * Their powers as a save answered, put in the users list (and their own page, if it's loaded) at once: a refetch of
	 * them under way is called off first, as it may hold the powers from before this save and land after it.
	 */
	async function patch(cache: QueryClient, change: PowersChange) {
		await cache.cancelQueries({ queryKey: keys.users });
		const mine = (u: UserSummary) => (u.id === user.id ? { ...u, powers: change.powers } : u);
		cache.setQueryData(queries.userList().queryKey, (list) => list && { ...list, users: list.users.map(mine) });
		cache.setQueryData(queries.user(user.id).queryKey, (detail) => detail && { ...detail, powers: change.powers });
	}

	// One save at a time for each courtier, each building on the last; a refused one (a page left open while their powers
	// changed elsewhere is answered 409) refetches what Herald has, and its toast says why.
	const save = action({
		run: (change: PowersRequest) => api.send<PowersChange>("PUT", `/api/users/${user.id}/powers`, change),
		serial: `powers:${uid}`, // this row's: one courtier's
		patch,
		affects: ["users"],
		done: (change) => {
			const labels = powerLabels(offered.data ?? [], change.powers);
			return labels.length ? `${who} now has ${labels.join(", ")}.` : `${who} has no extra powers now.`;
		},
		failed: () => void client.invalidateQueries({ queryKey: keys.users }),
	});

	/**
	 * The powers as this page has them while its saves are under way: the boxes show them and the next save builds on them,
	 * so no refetch landing meanwhile can undo a box just checked. Once the saves are done, the list Herald sent is shown.
	 */
	let pending = $state<string[]>([]);
	const granted = $derived(save.isPending ? pending : user.powers);

	function toggle(key: string, on: boolean) {
		const seen = granted;
		pending = withPower(offered.data ?? [], seen, key, on);
		save.mutate({ powers: pending, seen });
	}

	const id = (power: PowerInfo, part?: string) => `${uid}-${power.key}${part ? `-${part}` : ""}`;
	/** What describes a box beyond its label: what the power does, and what it risks. */
	const described = (power: PowerInfo) => [id(power, "summary"), ...(power.warning ? [id(power, "warning")] : [])].join(" ");
</script>

{#if offered.isError}
	<LoadError what="the powers" error={offered.error} retry={offered.refetch} />
{:else if !offered.data}
	<Skeleton class="h-24 w-full" />
{:else}
	<MonarchOnly>
		<ul class="grid gap-3" aria-label={`${who}'s powers`}>
			{#each offered.data as power (power.key)}
				<li class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5">
					<input
						id={id(power)}
						type="checkbox"
						class="mt-0.5 size-4 accent-foreground"
						checked={granted.includes(power.key)}
						aria-describedby={described(power)}
						onchange={(event) => toggle(power.key, event.currentTarget.checked)}
					/>
					<label for={id(power)}>{power.label}</label>
					<p id={id(power, "summary")} class="col-start-2 text-xs text-muted-foreground">{power.summary}</p>
					{#if power.warning}
						<p id={id(power, "warning")} class="col-start-2 flex items-start gap-1.5 text-xs text-warning">
							<TriangleAlert class="mt-px size-3.5 shrink-0" aria-hidden="true" />{power.warning}
						</p>
					{/if}
					<Collapsible.Root class="col-start-2">
						<Collapsible.Trigger class="group flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
							<ChevronRight class="size-3.5 transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />What Claude is told
						</Collapsible.Trigger>
						<Collapsible.Content class="pt-1 text-xs text-muted-foreground">{power.about}</Collapsible.Content>
					</Collapsible.Root>
				</li>
			{/each}
		</ul>
		{#snippet fallback()}<p class="text-muted-foreground">{powersRead(offered.data, user.powers)}</p>{/snippet}
	</MonarchOnly>
{/if}
