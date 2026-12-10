import { resolve } from "node:path";
import { Events, type Message } from "discord.js";
import { startAdmin } from "./admin/server.ts";
import { readMonarchPrompt, systemPrompt } from "./agent/index.ts";
import { Claude } from "./ai/index.ts";
import { keepInboxPruned, onFirstReady, onReady } from "./bot/boot.ts";
import { recordOutboundDm } from "./bot/dm-log.ts";
import { Herald } from "./bot/herald.ts";
import { installHooks } from "./bot/hooks.ts";
import { onMessage } from "./bot/router.ts";
import { exitOnSignals, type Stopper, shutdown } from "./bot/shutdown.ts";
import { ConfigError, loadConfig, ROOT } from "./config/index.ts";
import { connect, listenAsHerald } from "./court/index.ts";
import { openDb, Store } from "./db/index.ts";
import { createClient, disallowedIntentsHelp } from "./discord/client.ts";
import { fromDiscord } from "./runtime/tasks/index.ts";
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

// The moderation log, post origins and guards on discord.js (in the order that keeps a refused request out of the logs).
installHooks(herald);

// Each of these takes only what Discord itself sends, never an event running code fired (fromDiscord). Herald's own
// listeners are kept: code removing the client's listeners leaves them (listenAsHerald).
listenAsHerald(client, Events.MessageCreate, (message: Message) => onMessage(herald, message));
listenAsHerald(client, Events.MessageCreate, (message: Message) => recordOutboundDm(herald, message));
onFirstReady(client, (c) => onReady(herald, c, { safeMode: config.safeMode }));

// Generated code can leave stray promises or throw from callbacks; log it instead of dying.
listenAsHerald(process, "unhandledRejection", (reason: unknown) => logUncaught("Unhandled rejection", reason));
listenAsHerald(process, "uncaughtException", (err: unknown) => logUncaught("Uncaught exception", err));
// Code can emit "error" on the client itself, so its argument is described as one nothing caught is.
listenAsHerald(client, Events.Error, (err: unknown) => logUncaught("Discord client error", err));
// Run first at shutdown, before tasks pause and the database closes.
const stoppers: Stopper[] = [keepInboxPruned(store, config.admin.inboxRetentionDays)];
// Discord refusing the intents leaves discord.js stopped for good: say what to switch on, and shut down as a failed login
// does. Only Discord's own close counts, so code can't take Herald down by faking one (ctx.client.emit).
listenAsHerald(client, Events.ShardDisconnect, async (event: { code: number }) => {
  const help = fromDiscord() ? disallowedIntentsHelp(event.code) : null;
  if (!help) return;
  log.error(help);
  try {
    await shutdown(herald, stoppers);
  } finally {
    process.exit(1);
  }
});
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
  await connect(client, config.discordToken);
} catch (err) {
  log.error(`Could not log in to Discord (check DISCORD_TOKEN in .env): ${errorMessage(err)}`);
  try {
    await shutdown(herald, stoppers);
  } finally {
    process.exit(1);
  }
}
