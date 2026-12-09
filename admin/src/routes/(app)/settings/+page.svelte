<script lang="ts">
	import { tick } from "svelte";
	import { page } from "$app/state";
	import PageHeader from "#lib/components/page-header.svelte";
	import { SECTION_BODIES } from "#lib/components/settings/sections.ts";
	import { anchorsOf, SECTION_GROUPS, SECTIONS, type Section, sectionOf } from "#lib/settings.ts";

	/**
	 * Settings: a menu of sections on the left (one scrolling row on a phone), and the one the URL's hash names on the
	 * right, so each has a link of its own (/settings#court; /settings#model opens General at the model).
	 */
	const current = $derived(sectionOf(page.url.hash.slice(1)));
	const Body = $derived(SECTION_BODIES[current.id]);
	let pane = $state<HTMLElement>();

	// A section opens at its top, or at the group its hash names (#model); the browser can't find that group itself, as
	// the section is only drawn once the hash has changed.
	$effect(() => {
		const hash = page.url.hash.slice(1);
		void tick().then(() => {
			const anchor = anchorsOf(current).includes(hash) ? document.getElementById(hash) : null;
			if (anchor) anchor.scrollIntoView({ block: "start" });
			else pane?.scrollTo({ top: 0 });
		});
	});
</script>

{#snippet link(section: Section, className: string)}
	<a
		href={`#${section.id}`}
		aria-current={section === current ? "page" : undefined}
		class={[
			"rounded-md px-2 whitespace-nowrap transition-colors",
			className,
			section === current ? "bg-accent font-medium text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
		]}>{section.title}</a
	>
{/snippet}

<div class="flex min-h-0 flex-1 flex-col md:flex-row">
	<nav aria-label="Settings sections" class="shrink-0 border-b md:w-56 md:overflow-y-auto md:border-r md:border-b-0">
		<ul class="flex gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none] md:hidden">
			{#each SECTIONS as section (section.id)}<li class="flex">{@render link(section, "py-1")}</li>{/each}
		</ul>
		<div class="hidden gap-5 p-3 md:grid">
			{#each SECTION_GROUPS as group (group)}
				<div class="grid gap-px">
					<p class="px-2 pb-1 text-[11px] text-faint">{group}</p>
					{#each SECTIONS.filter((s) => s.group === group) as section (section.id)}{@render link(section, "block py-1.5")}{/each}
				</div>
			{/each}
		</div>
	</nav>
	<div bind:this={pane} class="min-h-0 flex-1 overflow-y-auto">
		<div class="w-full max-w-[768px] px-4 py-6 md:px-12 md:py-10">
			<PageHeader title={current.title} description={current.description} />
			<div class="grid gap-8"><Body /></div>
		</div>
	</div>
</div>
