<script lang="ts">
	import "./layout.css";
	import { QueryClientProvider } from "@tanstack/svelte-query";
	import { ModeWatcher } from "mode-watcher";
	import favicon from "#lib/assets/favicon.svg";
	import { Toaster } from "#lib/components/ui/sonner/index.js";
	import { queryClient } from "#lib/query-client.ts";
	import type { LayoutProps } from "./$types";

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<!-- Dark unless they chose otherwise (app.html sets it first, before the panel loads). -->
<ModeWatcher defaultMode="dark" />
<Toaster />
<QueryClientProvider client={queryClient}>
	{@render children()}
</QueryClientProvider>
