<script lang="ts">
	import Moon from "@lucide/svelte/icons/moon";
	import Sun from "@lucide/svelte/icons/sun";
	import { mode, toggleMode } from "mode-watcher";
	import { Button } from "#lib/components/ui/button/index.js";
</script>

<Button variant="ghost" size="icon" onclick={toggleMode} aria-label={mode.current === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
	{#if mode.current === "dark"}<Sun />{:else}<Moon />{/if}
</Button>
