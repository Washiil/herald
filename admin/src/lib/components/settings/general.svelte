<script lang="ts">
	import LoadError from "#lib/components/load-error.svelte";
	import { createQuery } from "@tanstack/svelte-query";
	import type { Effort, ModelChoice, ModelRequest, ModelSettings } from "$api";
	import { action } from "#lib/actions.svelte.ts";
	import { api } from "#lib/api.ts";
	import MonarchOnly from "#lib/components/monarch-only.svelte";
	import Segmented from "#lib/components/segmented.svelte";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Select from "#lib/components/ui/select/index.js";
	import { Skeleton } from "#lib/components/ui/skeleton/index.js";
	import { modelName } from "#lib/format.ts";
	import { EFFORT_LABELS, effortPhrase, offeredModels } from "#lib/models.ts";
	import { queries } from "#lib/queries.ts";
	import { session } from "#lib/session.ts";
	import SettingsGroup from "./settings-group.svelte";
	import SettingsRow from "./settings-row.svelte";

	/** Which model and effort Herald uses: each change applies at once (to the next Claude call); a courtier only sees them. */
	const settings = createQuery(() => queries.modelSettings());
	const s = $derived(settings.data);
	const models = $derived(s ? offeredModels(s) : []);
	const chosen = $derived(models.find((m) => m.id === s?.current.model));
	const isDefault = $derived(!!s && s.current.model === s.defaults.model && s.current.effort === s.defaults.effort);

	/**
	 * The model menu and the effort switch each keep what was picked in them; when a change fails, they're drawn
	 * afresh from what Herald still uses.
	 */
	let revision = $state(0);
	const done = (next: ModelSettings) => `Herald now uses ${modelName(next.current.model)} at ${effortPhrase(next.current.effort)} effort.`;
	// Each answer is the settings as they now are, so a second change right after this one builds on it.
	const answers = queries.modelSettings().queryKey;
	const apply = action({
		run: (body: ModelRequest) => api.send<ModelSettings>("PUT", "/api/settings/model", body),
		affects: ["settings", "overview"],
		answers,
		done,
		failed: () => revision++,
	});
	const reset = action({
		run: () => api.send<ModelSettings>("DELETE", "/api/settings/model"),
		affects: ["settings", "overview"],
		answers,
		done: (next) => ({ text: done(next), description: "Back to herald.toml's model and effort." }),
	});
	const busy = $derived(!session.isMonarch || apply.isPending || reset.isPending);
	const change = (patch: Partial<ModelChoice>) => s && apply.mutate({ ...s.current, ...patch });
	const price = (n: number) => (Number.isNaN(n) ? "?" : `$${n < 1 ? n.toFixed(2) : n}`);
</script>

<SettingsGroup id="model" title="Claude">
	{#if settings.isError}
		<div class="p-3"><LoadError what="the model settings" error={settings.error} retry={settings.refetch} /></div>
	{:else if !s}
		<div class="p-4"><Skeleton class="h-32 w-full" /></div>
	{:else}
		{#key revision}
			<SettingsRow label="Model" description="Plans decrees; ctx.ai and the panel's AI use it too.">
				<Select.Root type="single" value={s.current.model} disabled={busy} onValueChange={(model) => model !== s.current.model && change({ model })}>
					<Select.Trigger class="w-52" aria-label="Model">{chosen?.label ?? modelName(s.current.model)}</Select.Trigger>
					<Select.Content align="end">
						{#each models as model (model.id)}
							<Select.Item value={model.id} label={model.label}>
								<span class="grid gap-0.5 py-0.5 whitespace-normal">
									<span class="flex items-center gap-2">
										{model.label}
										{#if model.id === s.defaults.model}<span class="text-[11px] text-muted-foreground">herald.toml</span>{/if}
									</span>
									<span class="text-xs text-muted-foreground">{model.note}</span>
									<span class="text-xs text-muted-foreground tabular-nums">{price(model.input)} in · {price(model.output)} out per million tokens</span>
								</span>
							</Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>
			</SettingsRow>
			<SettingsRow label="Effort" description="How hard Claude thinks: more is slower and costs more, but handles trickier decrees.">
				<Segmented
					label="Effort"
					options={s.efforts.map((e) => ({ value: e, label: EFFORT_LABELS[e] }))}
					value={s.current.effort}
					disabled={busy}
					onchange={(effort: Effort) => change({ effort })}
				/>
			</SettingsRow>
		{/key}
		<SettingsRow label="herald.toml">
			{#snippet details()}
				{#if isDefault}
					In use: the file's {modelName(s.defaults.model)} at {effortPhrase(s.defaults.effort)} effort.
				{:else}
					Overridden here; the file says {modelName(s.defaults.model)} at {effortPhrase(s.defaults.effort)} effort.
				{/if}
			{/snippet}
			<MonarchOnly>
				<Button variant="outline" disabled={isDefault || reset.isPending} onclick={() => reset.mutate(undefined)}>Reset</Button>
			</MonarchOnly>
		</SettingsRow>
	{/if}
</SettingsGroup>
