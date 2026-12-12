/** Each Settings section's body (its id, title and place in the menu are in lib/settings.ts). */
import type { Component } from "svelte";
import type { ProfileTab, SectionId } from "#lib/settings.ts";
import About from "./about.svelte";
import Account from "./account.svelte";
import Appearance from "./appearance.svelte";
import BlockedChannels from "./blocked-channels.svelte";
import Court from "./court.svelte";
import General from "./general.svelte";

export const SECTION_BODIES: Record<SectionId, Component> = {
	general: General,
	court: Court,
	channels: BlockedChannels,
};

export const PROFILE_BODIES: Record<ProfileTab, Component> = {
	appearance: Appearance,
	account: Account,
	about: About,
};
