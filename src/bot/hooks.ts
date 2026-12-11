import type { Client } from "discord.js";
import { installCallbackGuards, installChannelBlockGuard, installConnectionGuard, installRestGuard } from "../court/index.ts";
import { installModerationLog } from "../discord/moderation-log.ts";
import { installPostOrigins } from "../runtime/tasks/index.ts";
import type { Herald } from "./herald.ts";

/**
 * Whether Herald has a role in a server, as Discord's cache tells it: yes when the cache can't tell, so no power changes a
 * role that may be Herald's. It can't when Herald's member isn't in it, or is a partial one with no roles known (looked up
 * by its id, not as `members.me`, which would make such a partial up), nor for a role the server's role cache doesn't
 * know, as a member's roles are read through it.
 */
function heraldMayHave(client: Client, guildId: string, roleId: string): boolean {
  const guild = client.guilds.cache.get(guildId);
  const me = client.user && guild?.members.cache.get(client.user.id);
  if (!guild || !me || me.partial) return true;
  return !guild.roles.cache.has(roleId) || me.roles.cache.has(roleId);
}

/**
 * Herald's hooks on discord.js, installed once at startup, in this order: the REST layer's inner hooks first (the
 * moderation log, and the post origins that tasks hearing Herald's posts depend on), so that the REST guard, wrapped
 * around them, refuses a request before they see it: a refused request is never logged as an action, nor noted as a
 * post. Then the guards on events: blocked channels, and the callbacks code registers, which keep the context of the work
 * that registered them (whose code, its scope, its chain) wherever they're called from. Last, Herald's connection to
 * Discord, which only Herald's own startup and shutdown may open or close.
 */
export function installHooks(herald: Herald): void {
  const { client } = herald;
  const isBlockedChannel = (id: string) => herald.isBlockedChannel(id);
  // Every ban, kick and timeout is logged with the decree or task behind it.
  installModerationLog(client.rest);
  // Every message Herald posts is noted with the code behind it, for tasks that hear Herald's posts.
  installPostOrigins(client.rest, herald.posts);
  // Every Discord API call made while a courtier is acting is checked against their allowlist and the powers the monarch
  // granted them, read from the database on each call the allowlist doesn't open (a grant or revoke holds from their
  // next), and no call from anyone may touch a blocked channel. Posts through Herald's persona webhooks count as posts in
  // their channels, and courtiers may make them, as they may answer interactions through Herald's application webhook.
  // What a power may act on is told from Discord's cache: Herald's roles, and whether a channel is a server's (a DM, or
  // one the cache doesn't know, isn't).
  installRestGuard(client.rest, {
    heraldId: () => client.user?.id,
    isBlockedChannel,
    webhooks: herald.personas,
    applicationId: () => client.application?.id,
    monarchId: herald.monarchId,
    powersOf: (courtierId) => herald.store.courtierPowers(courtierId),
    heraldMayHaveRole: (guildId, roleId) => heraldMayHave(client, guildId, roleId),
    isGuildChannel: (channelId) => client.channels.cache.get(channelId)?.isDMBased() === false,
  });
  // Events from blocked channels never reach a listener: commands there are ignored and tasks never see them...
  installChannelBlockGuard(client, isBlockedChannel);
  // ...including from event listeners and collectors a decree's or task's code registers, which Discord fires out of any
  // context, and keep that context: on Node's emitters (the client, collectors), the process's, and discord.js's REST
  // manager's; and the same for what Bun calls with no context at all: EventTarget listeners (an AbortSignal's, a
  // MessagePort's...), their on… handlers, finalizers and performance observers.
  installCallbackGuards(client.rest);
  // Logging Herald in or out, or its gateway, is Herald's own startup's and shutdown's alone.
  installConnectionGuard();
}
