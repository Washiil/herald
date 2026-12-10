import { installChannelBlockGuard, installListenerGuard, installRestGuard } from "../court/index.ts";
import { installModerationLog } from "../discord/moderation-log.ts";
import { installPostOrigins } from "../runtime/tasks/posts.ts";
import type { Herald } from "./herald.ts";

/**
 * Herald's hooks on discord.js, installed once at startup, in this order: the REST layer's inner hooks first (the
 * moderation log, and the post origins that tasks hearing Herald's posts depend on), so that the REST guard, wrapped
 * around them, refuses a request before they see it: a refused request is never logged as an action, nor noted as a
 * post. Then the guards on events: blocked channels, and courtiers' own listeners.
 */
export function installHooks(herald: Herald): void {
  const { client } = herald;
  const isBlockedChannel = (id: string) => herald.isBlockedChannel(id);
  // Every ban, kick and timeout is logged with the decree or task behind it.
  installModerationLog(client.rest);
  // Every message Herald posts is noted with the code behind it, for tasks that hear Herald's posts.
  installPostOrigins(client.rest, herald.posts);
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
