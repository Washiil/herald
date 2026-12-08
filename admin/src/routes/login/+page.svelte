<script lang="ts">
	import { goto } from "$app/navigation";
	import { page } from "$app/state";
	import { Alert, AlertDescription } from "#lib/components/ui/alert/index.js";
	import { Button } from "#lib/components/ui/button/index.js";
	import * as Card from "#lib/components/ui/card/index.js";
	import { Input } from "#lib/components/ui/input/index.js";
	import { Label } from "#lib/components/ui/label/index.js";
	import { api, ApiError } from "#lib/api.ts";
	import { BRAND } from "#lib/nav.ts";

	let token = $state("");
	let error = $state("");
	let busy = $state(false);

	/** Only pages of the panel: a crafted ?next= ("//evil.com", "/\\evil.com") can't send the browser to another site. */
	const next = $derived.by(() => {
		const target = new URL(page.url.searchParams.get("next") ?? "/", page.url.origin);
		return target.origin === page.url.origin ? target.pathname + target.search + target.hash : "/";
	});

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

<div class="flex min-h-svh items-center justify-center p-6">
	<Card.Root class="w-full max-w-sm">
		<Card.Header>
			<Card.Title class="flex items-center gap-2"><BRAND class="size-5" /> Herald</Card.Title>
			<Card.Description>Enter the admin token (HERALD_ADMIN_TOKEN in Herald's .env).</Card.Description>
		</Card.Header>
		<Card.Content>
			<form class="grid gap-4" onsubmit={submit}>
				<div class="grid gap-2">
					<Label for="token">Token</Label>
					<Input id="token" type="password" autocomplete="current-password" required bind:value={token} />
				</div>
				{#if error}
					<Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>
				{/if}
				<Button type="submit" disabled={busy || !token}>{busy ? "Logging in…" : "Log in"}</Button>
			</form>
		</Card.Content>
	</Card.Root>
</div>
