import "./env.ts"; // must run before anything reads process.env
import * as discord from "discord.js";
import { AttachmentBuilder, Client, Events, GatewayIntentBits, Partials, type Guild, type Message, type MessageReaction } from "discord.js";
import { describeContext, runAgent } from "./agent.ts";
import { collectAttachments } from "./attachments.ts";
import { handleBuiltin } from "./builtins.ts";
import { config } from "./config.ts";
import { acting, installRestGuard, type Requester } from "./court.ts";
import { buildCtx, findMember, forTask, type HeraldCtx } from "./ctx.ts";
import { openDb, Store, type OrderRow, type TaskRow } from "./db.ts";
import { matchOrder, ORDER_TIMEOUT_MS } from "./orders.ts";
import { runCode } from "./sandbox.ts";
import { TaskManager } from "./tasks.ts";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildModeration,
    GatewayIntentBits.DirectMessages,
  ],
  partials: [Partials.Message, Partials.Reaction, Partials.User, Partials.GuildMember, Partials.Channel],
});
const MONARCH_ID = config.monarchId();
// Every Discord API call made while a courtier is acting is checked against their allowlist.
installRestGuard(client.rest, {
  protectedMembers: () => ({ [MONARCH_ID]: "the monarch", ...(client.user ? { [client.user.id]: "Herald" } : {}) }),
});
const store = new Store(openDb(config.dbPath));
const tasks: TaskManager = new TaskManager({
  client,
  store,
  botId: () => client.user?.id,
  restoreCtx,
  prepareCtx: (ctx, row) => forTask(ctx as HeraldCtx, store, row.id),
  runAs: (row, fn) => (row.owner_id ? acting.run(courtierRequester(row.owner_id), fn) : fn()),
  onFailure: (row, error) => {
    const text = `Task ${row.id} ("${row.description}") was switched off after repeated failures: ${error}`;
    void tellUser(MONARCH_ID, text);
    if (row.owner_id) void tellUser(row.owner_id, text);
  },
});

/** The monarch, a courtier, or null for anyone else. */
function requesterFor(userId: string, fallbackName: string): Requester | null {
  if (userId === MONARCH_ID) return { id: userId, role: "monarch", name: fallbackName };
  const courtier = store.getCourtier(userId);
  return courtier ? { id: userId, role: "courtier", name: courtier.name } : null;
}

function courtierRequester(userId: string): Requester {
  return { id: userId, role: "courtier", name: store.getCourtier(userId)?.name ?? userId };
}

/** Rebuilds a task's ctx at boot, pointing at the channel where it was created. */
async function restoreCtx(row: TaskRow) {
  const channelId = row.command_id ? store.getCommand(row.command_id)?.channel_id : undefined;
  const fetched = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
  const channel = fetched?.isTextBased() ? fetched : null;
  const guild = (channel && !channel.isDMBased() ? channel.guild : null) ?? homeGuild();
  const requester: Requester = row.owner_id ? courtierRequester(row.owner_id) : { id: MONARCH_ID, role: "monarch", name: "the monarch" };
  return buildCtx({ client, store, monarchId: MONARCH_ID, tasks, requester, guild, channel });
}

/**
 * The server a DM decree acts on: HERALD_GUILD_ID if set, else the only server Herald is in,
 * else the server of the most recent in-server decree.
 */
function homeGuild(): Guild | null {
  if (config.guildId) return client.guilds.cache.get(config.guildId) ?? null;
  if (client.guilds.cache.size <= 1) return client.guilds.cache.first() ?? null;
  for (const c of store.recentCommands(50)) {
    const channel = client.channels.cache.get(c.channel_id);
    if (channel && !channel.isDMBased() && "guild" in channel) return channel.guild;
  }
  return client.guilds.cache.first() ?? null;
}

/** DMs a user. Returns false if the DM couldn't be delivered (e.g. DMs closed). */
async function tellUser(userId: string, text: string, files: AttachmentBuilder[] = []): Promise<boolean> {
  try {
    const user = await client.users.fetch(userId);
    const parts = chunk(text);
    for (const [i, part] of parts.entries()) await user.send({ content: part, files: i === parts.length - 1 ? files : [] });
    return true;
  } catch {
    console.warn(`Could not DM ${userId}:\n${text}`);
    return false;
  }
}

/**
 * Returns the command text if `message` is addressed to the bot, else null.
 * In a server that means an @mention; in a DM every message counts (a stray mention is stripped).
 */
function extractCommand(message: Message): string | null {
  const me = client.user;
  if (!me) return null;
  const strip = () => message.content.replace(new RegExp(`<@!?${me.id}>`, "g"), "").trim();
  if (message.channel.isDMBased()) return strip();
  return message.mentions.users.has(me.id) ? strip() : null;
}

/** Discord caps messages at 2000 characters. */
function chunk(text: string, size = 1900): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [""];
}

async function replyInChunks(message: Message, text: string, files: AttachmentBuilder[] = []): Promise<void> {
  const parts = chunk(text);
  for (const [i, part] of parts.entries()) {
    const payload = { content: part, files: i === parts.length - 1 ? files : [] };
    await (i === 0 ? message.reply(payload) : message.channel.isSendable() ? message.channel.send(payload) : null);
  }
}

/** Tells the requester something privately: by DM from a server, or as a reply inside the DM. */
async function tellPrivately(message: Message, requester: Requester, text: string, files: AttachmentBuilder[] = []): Promise<boolean> {
  if (message.inGuild()) return tellUser(requester.id, text, files);
  await replyInChunks(message, text, files).catch((err) => console.error("[dm reply failed]", err));
  return true;
}

/**
 * Runs a decree. In a server the channel only ever sees reactions (✅ / ❌), and failure details go to the
 * requester by DM. In a DM, failures are replied to right there. Anything a decree is meant to say is posted
 * by the generated code itself. The whole run happens "as" the requester, so courtier limits apply.
 */
async function handleCommand(message: Message, command: string, requester: Requester): Promise<void> {
  const commandId = store.insertCommand(message.channelId, command, requester.id);
  const pending = await message.react("⏳").catch(() => null);
  const result = await acting.run(requester, async (): Promise<{ ok: boolean; text: string }> => {
    try {
      const guild = message.guild ?? homeGuild();
      const channel = message.channel;
      const ctx = await buildCtx({ client, store, monarchId: MONARCH_ID, tasks, requester, guild, channel, message, attribution: { commandId } });
      const attachments = await collectAttachments(message);
      let context = describeContext(message, guild, store, tasks.list(), requester);
      if (attachments.lines.length) context += `\nAttachments:\n${attachments.lines.join("\n")}`;
      return await runAgent(command, context, { ctx, requester, store, tasks, commandId }, attachments.blocks);
    } catch (err) {
      return { ok: false, text: err instanceof Error ? err.message : String(err) };
    }
  });
  await finishCommand(message, commandId, command, requester, result, pending);
}

/**
 * Casts a saved order: runs its code directly, with no Claude call to plan it (ctx.ai calls inside it
 * still cost). It runs as the caster, so a courtier's order is held to courtier limits.
 */
async function handleOrder(message: Message, command: string, order: OrderRow, args: string, requester: Requester): Promise<void> {
  const commandId = store.insertCommand(message.channelId, command, requester.id);
  store.appendCommandCode(commandId, { tool: "order", description: order.name, code: order.code });
  store.markOrderUsed(order.name);
  const pending = await message.react("⏳").catch(() => null);
  const result = await acting.run(requester, async (): Promise<{ ok: boolean; text: string }> => {
    try {
      const guild = message.guild ?? homeGuild();
      const ctx = await buildCtx({ client, store, monarchId: MONARCH_ID, tasks, requester, guild, channel: message.channel, message, args, attribution: { commandId } });
      console.log(`[cmd ${commandId}] order ${order.name} (args: ${JSON.stringify(args)})`);
      const run = await runCode(order.code, { ctx, discord }, { timeoutMs: ORDER_TIMEOUT_MS });
      if (run.ok) return { ok: true, text: `Order "${order.name}" cast.` };
      return { ok: false, text: `Order "${order.name}" failed: ${run.error!.name}: ${run.error!.message}` };
    } catch (err) {
      return { ok: false, text: err instanceof Error ? err.message : String(err) };
    }
  });
  await finishCommand(message, commandId, command, requester, result, pending);
}

/** Records the outcome, swaps ⏳ for ✅ or ❌, and tells the requester privately about failures. */
async function finishCommand(
  message: Message,
  commandId: number,
  command: string,
  requester: Requester,
  result: { ok: boolean; text: string },
  pending: MessageReaction | null,
): Promise<void> {
  store.finishCommand(commandId, result.ok ? "ok" : "error", result.text);
  await pending?.users.remove(client.user!.id).catch(() => {});
  await message.react(result.ok ? "✅" : "❌").catch(() => {});
  if (result.ok) return;
  await tellPrivately(
    message,
    requester,
    message.inGuild() ? `❌ #${commandId} failed: ${message.url}\n> ${command.slice(0, 300)}\n${result.text}` : `❌ ${result.text}`,
  );
}

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot) return;
  if (!message.inGuild() && !message.channel.isDMBased()) return;
  const command = extractCommand(message);
  if (command === null) return;
  // Only the monarch and courtiers may command the herald.
  const requester = requesterFor(message.author.id, message.member?.displayName ?? message.author.username);
  if (!requester) return;

  // Built-in commands (and an empty message, which gets the help text) are answered privately.
  const builtin = await handleBuiltin(command || "help", {
    store,
    tasks,
    requester,
    findMember: (query) => {
      const guild = message.guild ?? homeGuild();
      return guild ? findMember(guild, query) : Promise.resolve([]);
    },
  });
  if (builtin) {
    const files = builtin.file ? [new AttachmentBuilder(Buffer.from(builtin.file.content), { name: builtin.file.name })] : [];
    const sent = await tellPrivately(message, requester, builtin.text, files);
    if (message.inGuild()) await message.react(sent ? "📬" : "❌").catch(() => {});
    return;
  }
  const cast = matchOrder(command, (name) => store.getOrder(name));
  if (cast) {
    await handleOrder(message, command, cast.order, cast.args, requester);
    return;
  }
  await handleCommand(message, command, requester);
});

client.once(Events.ClientReady, async (c) => {
  console.log(`Herald is ready as ${c.user.tag} (model ${config.model}, db ${config.dbPath})`);
  if (config.safeMode) {
    console.log("Safe mode: not restoring tasks.");
    return;
  }
  const { restored, failed } = await tasks.restoreAll();
  console.log(`Restored ${restored} task(s); ${failed.length} failed.`);
  if (failed.length) {
    await tellUser(
      MONARCH_ID,
      `On waking, ${failed.length} task(s) failed to restore:\n${failed.map((f) => `- ${f.row.id} ("${f.row.description}"): ${f.error}`).join("\n")}`,
    );
  }
});

// Generated code can leave stray promises or throw from callbacks; log it instead of dying.
process.on("unhandledRejection", (reason) => console.error("[unhandled rejection]", reason));
process.on("uncaughtException", (err) => console.error("[uncaught exception]", err));
client.on(Events.Error, (err) => console.error("[discord client error]", err));

await client.login(config.discordToken());
