import { installChannelBlockGuard, installListenerGuard, installRestGuard } from "../court/index.ts";
import { installModerationLog } from "../discord/moderation-log.ts";
import type { Herald } from "./herald.ts";

/**
 * Herald's hooks on discord.js, installed once at startup, in this order: the REST layer's inner hook first (the
 * moderation log), so that the REST guard, wrapped around it, refuses a request before it sees it: a refused request is
 * never logged as an action. Then the guards on events: blocked channels, and courtiers' own listeners.
 */
export function installHooks(herald: Herald): void {
  const { client } = herald;
  const isBlockedChannel = (id: string) => herald.isBlockedChannel(id);
  // Every ban, kick and timeout is logged with the decree or task behind it.
  installModerationLog(client.rest);
  // Every Discord API call made while a courtier is acting is checked against their allowlist, and no call from anyone
  // may touch a blocked channel. Posts through Herald's persona webhooks count as posts in their channels, and courtiers
  // may make them, as they may answer interactions through Herald's application webhook.
  installRestGuard(client.rest, {
    heraldId: () => client.user?.id,
    isBlockedChannel,
    webhooks: herald.personas,
    applicationId: () => client.application?.id,
  });
  // Events from blocked channels never reach a listener: commands there are ignored and tasks never see them...
  installChannelBlockGuard(client, isBlockedChannel);
  // ...including from event listeners and collectors a courtier's code registers, which Discord fires out of context.
  installListenerGuard();
}
