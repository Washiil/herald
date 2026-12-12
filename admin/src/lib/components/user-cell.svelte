<script lang="ts">
	import { scopedPath } from "#lib/guild.ts";
	import type { Role } from "$api";
	import StatusBadge from "./status-badge.svelte";
	import UserAvatar from "./user-avatar.svelte";

	/** A user as a link to their page: their picture (or initials) and name, and their role if given. */
	let { id, name, avatar = null, role, size = "sm" }: { id: string | null; name?: string | null; avatar?: string | null; role?: Role; size?: "sm" | "md" } =
		$props();
</script>

{#if id}
	<span class="inline-flex min-w-0 items-center gap-2 align-middle">
		<UserAvatar user={{ name: name ?? "?", avatar }} class={size === "sm" ? "size-6 text-[10px]" : "size-8"} />
		<a class="truncate font-medium hover:underline" href={scopedPath(`/users/${id}`)} title={name ? undefined : id}>{name ?? id}</a>
		{#if role}<StatusBadge kind="role" status={role} />{/if}
	</span>
{:else}
	<span class="text-muted-foreground">unknown</span>
{/if}
