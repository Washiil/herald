<script lang="ts">
	import X from "@lucide/svelte/icons/x";
	import type { StatusCleared, UserStatus } from "$api";
	import ConfirmDialog from "#lib/components/confirm-dialog.svelte";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";

	/**
	 * A user's statuses (ctx.status): each name, its server when they're in more than one, since when, until when and whose
	 * code set it. The monarch can clear one, which ends it for the server's tasks as any clearing does.
	 */
	let { userId, statuses }: { userId: string; statuses: UserStatus[] } = $props();
	/** The status asked about clearing (kept while the dialog closes, so its title doesn't blank). */
	let clearing = $state<UserStatus | null>(null);
	let confirming = $state(false);
	const servers = $derived(new Set(statuses.map((s) => s.guildId)).size);
	const clear = action({
		run: (s: UserStatus) => api.send<StatusCleared>("DELETE", `/api/users/${userId}/statuses/${encodeURIComponent(s.guildId)}/${s.name}`),
		affects: ["users"],
		done: (_cleared, s) => `Cleared ${s.name}.`,
	});
</script>

{#if !statuses.length}
	<p class="text-sm text-muted-foreground">No statuses. Code puts them on members with ctx.status, and tasks give them meaning.</p>
{:else}
	<ul class="divide-y rounded-lg border bg-card">
		{#each statuses as s (`${s.guildId}:${s.name}`)}
			<li class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-sm">
				<span class="font-mono font-medium">{s.name}</span>
				{#if servers > 1}<span class="text-xs text-muted-foreground">{s.guild ?? s.guildId}</span>{/if}
				<span class="min-w-0 text-xs text-muted-foreground">
					since <RelativeTime at={s.since} /> · {#if s.until === null}until cleared{:else}ends <RelativeTime at={s.until} />{/if} · set by {s.by.name ?? s.by.id}{s.byTask ? `'s task ${s.byTask}` : ""}
				</span>
				<MonarchOnly>
					<Button
						size="icon-sm"
						variant="ghost"
						class="ml-auto"
						disabled={clear.isPending}
						onclick={() => {
							clearing = s;
							confirming = true;
						}}
						aria-label={`Clear ${s.name}`}
						title="Clear"><X /></Button
					>
				</MonarchOnly>
			</li>
		{/each}
	</ul>
{/if}

<ConfirmDialog
	bind:open={confirming}
	title={`Clear ${clearing?.name ?? ""}?`}
	description="It ends now, for the server's tasks too, as any clearing does; only code can set it again."
	confirm="Clear"
	onconfirm={() => clearing && clear.mutate(clearing)}
/>
