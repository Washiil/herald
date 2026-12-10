<script lang="ts">
	import { createQuery } from "@tanstack/svelte-query";
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import BrandMark from "#lib/components/brand-mark.svelte";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { Separator } from "#lib/components/ui/separator/index.js";
	import { api, ApiError } from "#lib/api.ts";
	import { discordLoginPath, loginErrorMessage, nextPage } from "#lib/login.ts";
	import { queries } from "#lib/queries.ts";

	let token = $state("");
	let error = $state("");
	let busy = $state(false);

	const providers = createQuery(() => queries.providers());
	const bot = createQuery(() => queries.bot());
	const discord = $derived(providers.data?.discord === true);
	/** Why signing in with Discord sent them back here, if it did. */
	const sentBack = $derived(loginErrorMessage(page.url.searchParams.get("error")));
	/** Discord sends the browser back to Herald's https address, and the sign-in's cookie is https only: elsewhere the button can't work. */
	const secure = $derived(page.url.protocol === "https:");
	/** Only pages of the panel: a crafted ?next= ("//evil.com", "/\\evil.com") can't send the browser to another site. */
	const next = $derived(nextPage(page.url.searchParams.get("next"), page.url.origin));

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		busy = true;
		error = "";
		try {
			await api.login(token);
			await goto(next);
		} catch (err) {
			error = err instanceof ApiError ? err.message : "Herald didn't answer. Is it running?";
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head><title>Sign in · Herald</title></svelte:head>

<div class="flex min-h-svh flex-col items-center justify-center gap-6 p-6">
	<div class="flex items-center gap-2.5">
		<BrandMark class="size-8 rounded-lg ring-1 ring-border" />
		<p class="text-lg font-semibold tracking-tight">{bot.data?.name ?? "Herald"}</p>
	</div>
	<Card.Root class="w-full max-w-sm [--card-spacing:--spacing(6)]">
		<Card.Header>
			<Card.Title class="text-base">Sign in to the panel</Card.Title>
			<Card.Description>
				{discord ? "Sign in with Discord, or with a token." : "Enter a token from Herald's .env: HERALD_ADMIN_TOKEN, or HERALD_ADMIN_COURTIER_TOKEN for a courtier's panel."}
			</Card.Description>
		</Card.Header>
		<Card.Content class="grid gap-4">
			{#if sentBack}
				<Alert variant="destructive"><AlertDescription>{sentBack}</AlertDescription></Alert>
			{/if}
			{#if discord}
				<div class="grid gap-2">
					<!-- A full page load: SvelteKit's router would otherwise route this API path to the panel's catch-all page (and preload it on hover) instead of letting Herald send the browser on to Discord. -->
					<Button variant="outline" class="w-full" href={secure ? discordLoginPath(next) : undefined} disabled={!secure} data-sveltekit-reload>
						Sign in with Discord
					</Button>
					{#if !secure}
						<p class="text-xs text-muted-foreground">Discord works only at the panel's https address.</p>
					{/if}
				</div>
				<div class="flex items-center gap-3 text-xs text-muted-foreground" aria-hidden="true">
					<Separator class="flex-1" /> or <Separator class="flex-1" />
				</div>
			{/if}
			<form class="grid gap-4" onsubmit={submit}>
				<div class="grid gap-2">
					<!-- Either token: the monarch's, or the courtier login's. -->
					<Label for="token">Token</Label>
					<Input id="token" type="password" autocomplete="current-password" required bind:value={token} />
				</div>
				{#if error}
					<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
				{/if}
				<Button type="submit" disabled={busy || !token}>{busy ? "Signing in…" : "Sign in"}</Button>
			</form>
		</Card.Content>
	</Card.Root>
</div>
