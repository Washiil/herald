import "./config/env.ts"; // must run before anything reads process.env
import { Events } from "discord.js";
import { onReady } from "./bot/boot.ts";
import { Herald } from "./bot/herald.ts";
import { onMessage } from "./bot/router.ts";
import { config } from "./config/index.ts";
import { installChannelBlockGuard, installListenerGuard, installRestGuard } from "./court/index.ts";
import { openDb, Store } from "./db/index.ts";
import { createClient, explainDisallowedIntents } from "./discord/client.ts";

const client = createClient();
const monarchId = config.monarchId(); // fail fast, before touching the database
const herald = new Herald(client, new Store(openDb(config.dbPath)), monarchId);
const isBlockedChannel = (id: string) => herald.isBlockedChannel(id);
// Every Discord API call made while a courtier is acting is checked against their allowlist,
// and no call from anyone may touch a blocked channel.
installRestGuard(client.rest, { protectedMembers: () => herald.protectedMembers(), isBlockedChannel });
// Events from blocked channels never reach a listener: commands there are ignored and tasks never see them.
installChannelBlockGuard(client, isBlockedChannel);
// ...including from event listeners and collectors a courtier's code registers, which Discord fires out of context.
installListenerGuard();

client.on(Events.MessageCreate, (message) => onMessage(herald, message));
client.once(Events.ClientReady, (c) => onReady(herald, c));

// Generated code can leave stray promises or throw from callbacks; log it instead of dying.
process.on("unhandledRejection", (reason) => console.error("[unhandled rejection]", reason));
process.on("uncaughtException", (err) => console.error("[uncaught exception]", err));
client.on(Events.Error, (err) => console.error("[discord client error]", err));
explainDisallowedIntents(client);

await client.login(config.discordToken());
