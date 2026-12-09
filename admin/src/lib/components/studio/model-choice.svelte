<script lang="ts">
	import ChevronDown from "@lucide/svelte/icons/chevron-down";
	import Cpu from "@lucide/svelte/icons/cpu";
	import { createQuery } from "@tanstack/svelte-query";
	import type { Effort, ModelChoice } from "$api";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as DropdownMenu from "#lib/components/ui/dropdown-menu/index.js";
	import { modelName } from "#lib/format.ts";
	import { EFFORT_LABELS, effortPhrase, offeredModels } from "#lib/models.ts";
	import { queries } from "#lib/queries.ts";

	/**
	 * The model and effort a Studio session asks Claude with: Settings' models, or Herald's current choice (null), which
	 * follows Settings. Each is chosen apart.
	 */
	let {
		model,
		effort,
		onchange,
	}: { model: string | null; effort: Effort | null; onchange: (choice: { model: string | null; effort: Effort | null }) => void } = $props();
	const settings = createQuery(() => queries.modelSettings());
	const s = $derived(settings.data);
	/** What a turn would use now. */
	const using = $derived<ModelChoice | null>(s ? { model: model ?? s.current.model, effort: effort ?? s.current.effort } : null);
	/** The radio groups' value for "Herald's current". */
	const HERALDS = "";
</script>

<DropdownMenu.Root>
	<DropdownMenu.Trigger>
		{#snippet child({ props })}
			<Button {...props} type="button" variant="ghost" size="sm" class="shrink-0 gap-1 px-2 text-xs text-muted-foreground" aria-label={using ? `Model and effort: ${modelName(using.model)} · ${effortPhrase(using.effort)}` : "Model and effort"} title="The model and effort this session asks Claude with">
				<Cpu class="size-3.5" />
				{#if using}<span class="hidden sm:inline">{modelName(using.model)} · {effortPhrase(using.effort)}</span>{/if}
				<ChevronDown class="size-3 opacity-60" />
			</Button>
		{/snippet}
	</DropdownMenu.Trigger>
	<DropdownMenu.Content align="end" class="w-64">
		{#if s}
			<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Model</DropdownMenu.Label>
			<DropdownMenu.RadioGroup value={model ?? HERALDS} onValueChange={(v) => onchange({ model: v || null, effort })}>
				<DropdownMenu.RadioItem value={HERALDS} closeOnSelect={false}>Herald's current <span class="ml-auto text-xs text-muted-foreground">{modelName(s.current.model)}</span></DropdownMenu.RadioItem>
				{#each offeredModels(s) as option (option.id)}
					<DropdownMenu.RadioItem value={option.id} closeOnSelect={false}>{option.label}</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
			<DropdownMenu.Separator />
			<DropdownMenu.Label class="text-xs font-normal text-muted-foreground">Effort</DropdownMenu.Label>
			<DropdownMenu.RadioGroup value={effort ?? HERALDS} onValueChange={(v) => onchange({ model, effort: (v || null) as Effort | null })}>
				<DropdownMenu.RadioItem value={HERALDS} closeOnSelect={false}>Herald's current <span class="ml-auto text-xs text-muted-foreground">{effortPhrase(s.current.effort)}</span></DropdownMenu.RadioItem>
				{#each s.efforts as level (level)}
					<DropdownMenu.RadioItem value={level} closeOnSelect={false}>{EFFORT_LABELS[level]}</DropdownMenu.RadioItem>
				{/each}
			</DropdownMenu.RadioGroup>
		{:else}
			<p class="px-2 py-1.5 text-sm text-muted-foreground">{settings.error?.message ?? "Loading the models…"}</p>
		{/if}
	</DropdownMenu.Content>
</DropdownMenu.Root>
