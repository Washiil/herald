import { resolve } from "node:path";
import { Events } from "discord.js";
import { startAdmin } from "./admin/server.ts";
import { readMonarchPrompt, systemPrompt } from "./agent/index.ts";
import { Claude } from "./ai/index.ts";
import { keepInboxPruned, onReady } from "./bot/boot.ts";
import { recordOutboundDm } from "./bot/dm-log.ts";
import { Herald } from "./bot/herald.ts";
import { onMessage } from "./bot/router.ts";
import { exitOnSignals, type Stopper, shutdown } from "./bot/shutdown.ts";
import { ConfigError, loadConfig, ROOT } from "./config/index.ts";
import { installChannelBlockGuard, installListenerGuard, installRestGuard } from "./court/index.ts";
import { openDb, Store } from "./db/index.ts";
import { createClient, explainDisallowedIntents } from "./discord/client.ts";
import { installModerationLog } from "./discord/moderation-log.ts";
import { errorMessage } from "./util/errors.ts";
import { log, logUncaught, setLogLevel } from "./util/log.ts";

function configOrExit() {
  try {
    return loadConfig();
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    console.error(err.message);
    process.exit(1);
  }
}

// Fail fast on bad configuration, before touching the database or Discord.
const config = configOrExit();
setLogLevel(config.logLevel);
const monarchPrompt = readMonarchPrompt(config.promptPath);
log.info(`Starting Herald (model ${config.model}, effort ${config.effort}, db ${config.dbPath}).`);
log.info(
  monarchPrompt
    ? `Using your prompt from ${config.promptPath} (${monarchPrompt.length} chars).`
    : `No prompt of your own (${config.promptPath} is missing or empty).`,
);

const client = createClient();
const store = new Store(openDb(config.dbPath, { blockedChannels: config.blockedByDefault }));
const claude = new Claude(config.model, config.effort);
// The monarch may have switched the model from the admin panel; that choice outlives restarts.
claude.choose(store.modelChoice());
if (claude.switched) log.info(`Using ${claude.model} (effort ${claude.effort}), as chosen in the admin panel, over herald.toml's.`);
const herald = new Herald({
  client,
  store,
  monarchId: config.monarchId,
  guildId: config.guildId,
  agent: { claude, systemPrompt: systemPrompt(monarchPrompt), monarchPrompt },
});

const isBlockedChannel = (id: string) => herald.isBlockedChannel(id);
// Every ban, kick and timeout is logged with the decree or task behind it (before the guard, so refusals aren't).
installModerationLog(client.rest);
// Every Discord API call made while a courtier is acting is checked against their allowlist,
// and no call from anyone may touch a blocked channel.
// Posts through Herald's persona webhooks count as posts in their channels, and courtiers may make them, as they may
// answer interactions through Herald's application webhook.
installRestGuard(client.rest, {
  heraldId: () => client.user?.id,
  isBlockedChannel,
  webhooks: herald.personas,
  applicationId: () => client.application?.id,
});
// Events from blocked channels never reach a listener: commands there are ignored and tasks never see them.
installChannelBlockGuard(client, isBlockedChannel);
// ...including from event listeners and collectors a courtier's code registers, which Discord fires out of context.
installListenerGuard();

client.on(Events.MessageCreate, (message) => onMessage(herald, message));
client.on(Events.MessageCreate, (message) => recordOutboundDm(herald, message));
client.once(Events.ClientReady, (c) => onReady(herald, c, { safeMode: config.safeMode }));

// Generated code can leave stray promises or throw from callbacks; log it instead of dying.
process.on("unhandledRejection", (reason) => logUncaught("Unhandled rejection", reason));
process.on("uncaughtException", (err) => logUncaught("Uncaught exception", err));
// Code can emit "error" on the client itself, so its argument is described as one nothing caught is.
client.on(Events.Error, (err) => logUncaught("Discord client error", err));
explainDisallowedIntents(client);
// Run first at shutdown, before tasks pause and the database closes.
const stoppers: Stopper[] = [keepInboxPruned(store, config.admin.inboxRetentionDays)];
if (config.admin.enabled) {
  try {
    const admin = startAdmin(herald, {
      host: config.admin.host,
      port: config.admin.port,
      token: config.admin.token,
      courtierLogin: config.admin.courtierLogin,
      staticDir: resolve(ROOT, "admin/build"),
      dbPath: config.dbPath,
      discord: config.admin.discord,
    });
    stoppers.push(admin.stop);
  } catch (err) {
    log.error(`The admin panel could not start (is port ${config.admin.port} free?): ${errorMessage(err)}`);
  }
}
// Ctrl-C or a service stop pauses tasks (they resume on the next start) and closes the database.
exitOnSignals(herald, stoppers);

try {
  await client.login(config.discordToken);
} catch (err) {
  log.error(`Could not log in to Discord (check DISCORD_TOKEN in .env): ${errorMessage(err)}`);
  await shutdown(herald, stoppers);
  process.exit(1);
}
