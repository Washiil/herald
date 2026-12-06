import "./env.ts"; // must run before anything reads process.env
import { Events } from "discord.js";
import { onReady } from "./bot/boot.ts";
import { createClient } from "./bot/client.ts";
import { Herald } from "./bot/herald.ts";
import { onMessage } from "./bot/router.ts";
import { config } from "./config.ts";
import { installListenerGuard, installRestGuard } from "./court/index.ts";
import { openDb, Store } from "./db/index.ts";

const client = createClient();
const monarchId = config.monarchId(); // fail fast, before touching the database
const herald = new Herald(client, new Store(openDb(config.dbPath)), monarchId);
// Every Discord API call made while a courtier is acting is checked against their allowlist.
installRestGuard(client.rest, { protectedMembers: () => herald.protectedMembers() });
// ...including from event listeners and collectors a courtier's code registers, which Discord fires out of context.
installListenerGuard();

client.on(Events.MessageCreate, (message) => onMessage(herald, message));
client.once(Events.ClientReady, (c) => onReady(herald, c));

// Generated code can leave stray promises or throw from callbacks; log it instead of dying.
process.on("unhandledRejection", (reason) => console.error("[unhandled rejection]", reason));
process.on("uncaughtException", (err) => console.error("[uncaught exception]", err));
client.on(Events.Error, (err) => console.error("[discord client error]", err));

await client.login(config.discordToken());
