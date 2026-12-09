<script lang="ts">
	import Check from "@lucide/svelte/icons/check";
	import { createQuery } from "@tanstack/svelte-query";
	import type { Effort, ModelChoice, ModelRequest, ModelSettings } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import Segmented from "#lib/components/segmented.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { modelName } from "#lib/format.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";

	/** Which model and effort Herald uses, chosen live: the monarch picks, a courtier only sees. */
	const settings = createQuery(() => queries.modelSettings());
	const s = $derived(settings.data);

	/** What's picked here, before it's applied; starts as what Herald uses. */
	let picked = $state<ModelChoice | null>(null);
	const choice = $derived(picked ?? s?.current);
	const dirty = $derived(!!s && !!picked && (picked.model !== s.current.model || picked.effort !== s.current.effort));
	const isDefault = (c: ModelChoice | undefined, d: ModelChoice) => c?.model === d.model && c?.effort === d.effort;
	/** The offered models, and herald.toml's own when it isn't one of them. */
	const models = $derived(
		s && !s.models.some((m) => m.id === s.defaults.model)
			? [...s.models, { id: s.defaults.model, label: modelName(s.defaults.model), note: "herald.toml's model", input: Number.NaN, output: Number.NaN }]
			: (s?.models ?? []),
	);

	const done = (next: ModelSettings) => `Herald now uses ${modelName(next.current.model)} at ${next.current.effort} effort.`;
	const apply = action({
		run: (body: ModelRequest) => api.send<ModelSettings>("PUT", "/api/settings/model", body),
		affects: ["settings", "overview"],
		done,
	});
	const reset = action({
		run: () => api.send<ModelSettings>("DELETE", "/api/settings/model"),
		affects: ["settings", "overview"],
		done: (next) => ({ text: done(next), description: "Back to herald.toml's model and effort." }),
	});
	const price = (n: number) => (Number.isNaN(n) ? "?" : `$${n < 1 ? n.toFixed(2) : n}`);
	const pick = (patch: Partial<ModelChoice>) => choice && (picked = { ...choice, ...patch });
</script>

{#if settings.isError}
	<p class="text-sm text-destructive" role="alert">Couldn't load the model settings: {settings.error.message}</p>
{:else if !s || !choice}
	<Skeleton class="h-56 w-full" />
{:else}
	<div class="grid gap-5">
		<div role="radiogroup" aria-label="Model" class="grid gap-2 sm:grid-cols-2">
			{#each models as model (model.id)}
				{@const chosen = model.id === choice.model}
				<button
					type="button"
					role="radio"
					aria-checked={chosen}
					disabled={!session.isMonarch}
					onclick={() => pick({ model: model.id })}
					class={[
						"relative grid gap-1 rounded-lg border p-3 pr-9 text-left transition-colors disabled:cursor-default",
						chosen ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-accent/50",
					]}
				>
					<span class="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
						{model.label}
						{#if model.id === s.current.model}<span class="rounded-full bg-primary/10 px-1.5 text-[11px] text-primary">in use</span>{/if}
						{#if model.id === s.defaults.model}<span class="rounded-full bg-muted px-1.5 text-[11px] text-muted-foreground">herald.toml</span>{/if}
					</span>
					<span class="text-xs text-muted-foreground">{model.note}</span>
					<span class="text-xs tabular-nums text-muted-foreground">{price(model.input)} in · {price(model.output)} out <span class="opacity-70">per million tokens</span></span>
					{#if chosen}<Check class="absolute top-3 right-3 size-4 text-primary" />{/if}
				</button>
			{/each}
		</div>

		<div class="grid gap-2">
			<span class="text-sm font-medium" id="effort-label">Effort</span>
			<Segmented
				label="Effort"
				options={s.efforts.map((e) => ({ value: e, label: e }))}
				value={choice.effort}
				disabled={!session.isMonarch}
				onchange={(effort: Effort) => pick({ effort })}
			/>
			<p class="text-xs text-muted-foreground">How hard Claude thinks. Higher is slower and costs more, but handles trickier decrees.</p>
		</div>

		<div class="flex flex-wrap items-center gap-3 border-t pt-4">
			{#if session.isMonarch}
				<Button disabled={!dirty || apply.isPending} onclick={() => picked && apply.mutate(picked, { onSuccess: () => (picked = null) })}>
					{apply.isPending ? "Applying…" : "Apply"}
				</Button>
				{#if dirty}<Button variant="ghost" onclick={() => (picked = null)}>Discard</Button>{/if}
				{#if !isDefault(s.current, s.defaults)}
					<Button variant="ghost" disabled={reset.isPending} onclick={() => reset.mutate(undefined, { onSuccess: () => (picked = null) })}>
						Back to herald.toml's
					</Button>
				{/if}
			{/if}
			<p class="text-xs text-muted-foreground sm:ml-auto">
				{#if isDefault(s.current, s.defaults)}
					Using herald.toml's choice.
				{:else}
					Chosen here; herald.toml says {modelName(s.defaults.model)} at {s.defaults.effort}.
				{/if}
				Changes apply to the next Claude call, without a restart.
			</p>
		</div>
	</div>
{/if}
