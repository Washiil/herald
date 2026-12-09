<script lang="ts">
	import Markdown from "svelte-exmarkdown";
	import { gfmPlugin } from "svelte-exmarkdown/gfm";
	import MdImage from "#lib/components/md-image.svelte";
	import MdLink from "#lib/components/md-link.svelte";

	/**
	 * Claude's answer as markdown. Answers can quote what people wrote on Discord, so: raw HTML in it is
	 * shown as text (no rehype-raw plugin), links are checked before they're links, and images are never loaded.
	 */
	let { text }: { text: string } = $props();
	const plugins = [gfmPlugin(), { renderer: { a: MdLink, img: MdImage } }];
</script>

<div class="prose prose-sm max-w-none text-sm/relaxed dark:prose-invert prose-code:font-medium prose-code:before:content-none prose-code:after:content-none [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_pre]:overflow-auto [&_pre]:rounded-md [&_pre]:bg-muted [&_pre]:p-3 [&_table]:text-xs">
	<Markdown md={text} {plugins} />
</div>
