<script lang="ts">
	import { setMode, userPrefersMode } from "mode-watcher";
	import { THEMES, type Theme } from "#lib/themes.ts";
	import SettingsGroup from "./settings-group.svelte";

	/** The colour mode, as three small previews of the panel to pick from. Kept in this browser, for whoever uses it. */

	/** Each mode's preview: the page behind, the lines of text on it, and the red accent. System is half of each. */
	const PREVIEWS: Record<Theme, { page: string; lines: string }> = {
		dark: { page: "bg-[#08090a]", lines: "bg-white/30" },
		light: { page: "bg-white", lines: "bg-black/30" },
		system: { page: "bg-[linear-gradient(90deg,#08090a_50%,#ffffff_50%)]", lines: "bg-[#8a8f98]/60" },
	};
</script>

<SettingsGroup title="Theme" description="Kept in this browser. System follows your device's light or dark setting.">
	<div role="group" aria-label="Theme" class="grid grid-cols-3 gap-3 p-4">
		{#each THEMES as theme (theme.value)}
			{@const chosen = userPrefersMode.current === theme.value}
			<button
				type="button"
				aria-pressed={chosen}
				class="group grid gap-2 text-center outline-none"
				onclick={() => setMode(theme.value)}
			>
				<span
					class={[
						"block h-20 overflow-hidden rounded-md border p-2.5 text-left transition-colors group-focus-visible:outline-2 group-focus-visible:outline-ring",
						PREVIEWS[theme.value].page,
						chosen ? "border-foreground ring-1 ring-foreground" : "border-input group-hover:border-muted-foreground",
					]}
					aria-hidden="true"
				>
					<span class={["block h-1.5 w-10 rounded-full", PREVIEWS[theme.value].lines]}></span>
					<span class={["mt-1.5 block h-1.5 w-16 rounded-full opacity-50", PREVIEWS[theme.value].lines]}></span>
					<span class="mt-3 block h-3 w-8 rounded-sm bg-brand"></span>
				</span>
				<span class={chosen ? "text-foreground" : "text-muted-foreground group-hover:text-foreground"}>{theme.label}</span>
			</button>
		{/each}
	</div>
</SettingsGroup>
