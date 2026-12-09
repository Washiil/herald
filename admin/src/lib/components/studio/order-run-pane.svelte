<script lang="ts">
	import type { Snippet } from "svelte";
	import CircleAlert from "@lucide/svelte/icons/circle-alert";
	import MessageSquareShare from "@lucide/svelte/icons/message-square-share";
	import Play from "@lucide/svelte/icons/play";
	import ScrollText from "@lucide/svelte/icons/scroll-text";
	import { useQueryClient } from "@tanstack/svelte-query";
	import type { OrderCastRequest, OrderCastResponse, OrderDetail } from "$api";
	import { api } from "#lib/api.ts";
	import EmptyState from "#lib/components/empty-state.svelte";
	import RelativeTime from "#lib/components/relative-time.svelte";
	import DeployOutcomeAlert from "#lib/components/studio/deploy-outcome.svelte";
	import GuildPicker from "#lib/components/studio/guild-picker.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { BADGES } from "#lib/badges.ts";
	import { clock, count, usd } from "#lib/format.ts";
	import { keys } from "#lib/queries.ts";
	import type { DeployOutcome } from "#lib/studio/deploy.ts";
	import { failurePrompt } from "#lib/studio/run.ts";
	import { TONE_DOT } from "#lib/tones.ts";

	/**
	 * The order the Studio is working on, once it's saved: cast it once with some arguments, in a server, and see how each
	 * cast went, newest first (kept while the page is open): whether it worked, what it replied (which comes back here
	 * instead of being posted), what it returned, how long it took and what it cost. A failure can go to the chat (`onsend`).
	 * `saved` says whether the draft is what's saved: a cast runs the saved code.
	 */
	let {
		order,
		linked,
		failed,
		saved,
		guildId,
		onguild,
		outcome,
		ondismiss,
		onsend,
		status,
	}: {
		order: OrderDetail | undefined;
		linked: boolean;
		failed?: string;
		saved: boolean;
		guildId: string | null;
		onguild: (id: string) => void;
		outcome: DeployOutcome | null;
		ondismiss: () => void;
		onsend: (prompt: string) => void;
		/** Its first line: the task's or order's state and what can be done with it (the Studio's own). */
		status: Snippet;
	} = $props();
	const client = useQueryClient();

	type Cast = OrderCastResponse & { at: number; text: string };
	/** How many casts the pane keeps showing, the latest. */
	const MAX_CASTS = 20;
	let args = $state("");
	let casting = $state(false);
	let error = $state<string | null>(null);
	let casts = $state<Cast[]>([]);

	async function cast(event: SubmitEvent) {
		event.preventDefault();
		if (!order || casting) return;
		casting = true;
		error = null;
		const body: OrderCastRequest = { args, guildId: guildId ?? undefined };
		try {
			const r = await api.send<OrderCastResponse>("POST", `/api/orders/${order.name}/cast`, body);
			casts = [{ ...r, at: Date.now(), text: `${order.name} ${args}`.trim() }, ...casts].slice(0, MAX_CASTS);
			void client.invalidateQueries({ queryKey: keys.orders });
		} catch (err) {
			error = err instanceof Error ? err.message : String(err);
		} finally {
			casting = false;
		}
	}

	const send = (c: Cast) => onsend(failurePrompt({ at: c.at, text: `Cast as “${c.text}”, it failed. ${c.result}` }, []));
	const empty = $derived(
		failed === undefined
			? { icon: ScrollText, heading: "Not saved yet", text: "Save the order, then cast it here once to try it: what it replies shows here instead of in Discord." }
			: { icon: CircleAlert, heading: "Couldn't load the order", text: failed },
	);
</script>

<div class="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] content-start gap-5 overflow-y-auto p-3">
	<!-- Its status line first, in the pane's own flow (the panes have no title rows: what each is, is plain). -->
	<div class="flex min-h-5 min-w-0 items-center gap-2 text-xs">{@render status()}</div>
	{#if outcome}<DeployOutcomeAlert {outcome} {ondismiss} onsend={(text) => onsend(failurePrompt({ at: Date.now(), text }, []))} />{/if}

	{#if order}
		<p class="flex flex-wrap gap-x-1.5 text-xs text-muted-foreground">
			<span>Cast {count(order.uses)} time{order.uses === 1 ? "" : "s"}</span>
			{#if order.last_used_at}<span>· last <RelativeTime at={order.last_used_at} /></span>{/if}
		</p>

		<form class="grid gap-2" onsubmit={cast}>
			<div class="flex items-center gap-1.5">
				<Input class="h-7 min-w-0 flex-1 font-mono text-xs" placeholder="arguments, if any" aria-label="Arguments: the words after its name" bind:value={args} maxlength={2000} />
				<GuildPicker {guildId} label="Cast it in" {onguild} />
				<Button type="submit" size="sm" disabled={casting}><Play />{casting ? "Casting…" : "Cast once"}</Button>
			</div>
			<p class="text-[11px] text-muted-foreground">
				{#if !saved}<span class="text-warning">Casts the saved code: your edits aren't saved yet.</span>{/if}
				It acts for real, as if you'd cast it in a DM to Herald; what it replies shows here instead.
			</p>
			{#if error}<p class="text-xs text-destructive" role="alert">{error}</p>{/if}
		</form>

		<section class="flex min-w-0 flex-col gap-3" aria-label="Casts">
			<h3 class="text-[11px] font-medium text-faint">Casts</h3>
			{#each casts as c (c.decreeId)}
				<div class="grid min-w-0 gap-1.5">
					<div class="flex items-center gap-2 font-mono text-[11px]">
						<span class={["size-1.5 shrink-0 rounded-full", TONE_DOT[BADGES.decree[c.status].tone]]} title={BADGES.decree[c.status].label}></span>
						<span class="text-faint tabular-nums">{clock(c.at)}</span>
						<span class="min-w-0 truncate" title={c.text}>{c.text}</span>
						<span class="ml-auto shrink-0 text-muted-foreground tabular-nums">{c.ms} ms{c.cost ? ` · ${usd(c.cost)}` : ""}</span>
						<a href={`/decrees/${c.decreeId}`} class="shrink-0 text-muted-foreground hover:text-foreground hover:underline">#{c.decreeId}</a>
					</div>
					{#each c.replies as reply, i (i)}
						<p class="rounded-md border bg-muted/40 px-2.5 py-1.5 text-xs whitespace-pre-wrap wrap-anywhere">{reply}</p>
					{/each}
					{#if c.status === "error"}
						<pre class="max-h-32 overflow-auto font-mono text-[11px] whitespace-pre-wrap wrap-anywhere text-destructive">{c.result}</pre>
						<Button size="xs" variant="ghost" class="w-fit" onclick={() => send(c)} title="Ask Claude about this in the chat"><MessageSquareShare /> Send to chat</Button>
					{:else if c.status === "declined"}
						<!-- Refused by one of Herald's guards (courtier limits, a blocked channel or code): a rule, not a bug to fix. -->
						<p class="text-[11px] whitespace-pre-wrap wrap-anywhere text-muted-foreground">{c.outcome}</p>
					{:else}
						<details class="text-[11px] text-muted-foreground">
							<summary class="cursor-pointer select-none">What it returned{c.replies.length ? "" : " (it replied nothing)"}</summary>
							<pre class="mt-1 max-h-32 overflow-auto font-mono whitespace-pre-wrap wrap-anywhere">{c.result}</pre>
						</details>
					{/if}
				</div>
			{:else}
				<p class="text-xs text-muted-foreground">None yet. Each cast from here shows up here.</p>
			{/each}
		</section>
	{:else if linked && failed === undefined}
		<Skeleton class="h-40 w-full" />
	{:else}
		<EmptyState icon={empty.icon} title={empty.heading}>{empty.text}</EmptyState>
	{/if}
</div>
