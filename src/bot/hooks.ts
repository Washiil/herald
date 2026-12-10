import { installCallbackGuards, installChannelBlockGuard, installConnectionGuard, installRestGuard } from "../court/index.ts";
import { installModerationLog } from "../discord/moderation-log.ts";
import { installPostOrigins } from "../runtime/tasks/posts.ts";
import type { Herald } from "./herald.ts";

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
  // ...including from event listeners and collectors a decree's or task's code registers, which Discord fires out of any
  // context, and keep that context: on Node's emitters (the client, collectors), the process's, and discord.js's REST
  // manager's; and the same for what Bun calls with no context at all: EventTarget listeners (an AbortSignal's, a
  // MessagePort's...), their on… handlers, finalizers and performance observers.
  installCallbackGuards(client.rest);
  // Logging Herald in or out, or its gateway, is Herald's own startup's and shutdown's alone.
  installConnectionGuard();
}
