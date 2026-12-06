import "./env.ts"; // must run before anything reads process.env
import { AttachmentBuilder, Client, Events, GatewayIntentBits, Partials, type Guild, type Message } from "discord.js";
import { describeContext, runAgent } from "./agent.ts";
import { collectAttachments } from "./attachments.ts";
import { handleBuiltin } from "./builtins.ts";
import { config } from "./config.ts";
import { buildCtx, forTask, type HeraldCtx } from "./ctx.ts";
import { openDb, Store, type TaskRow } from "./db.ts";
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
const store = new Store(openDb(config.dbPath));
const tasks: TaskManager = new TaskManager({
  client,
  store,
  botId: () => client.user?.id,
  restoreCtx,
  prepareCtx: (ctx, row) => forTask(ctx as HeraldCtx, store, row.id),
  onFailure: (row, error) => void tellMonarch(`Task ${row.id} ("${row.description}") was switched off after repeated failures: ${error}`),
});

/** Rebuilds a task's ctx at boot, pointing at the channel where it was created. */
async function restoreCtx(row: TaskRow) {
  const channelId = row.command_id ? store.getCommand(row.command_id)?.channel_id : undefined;
  const fetched = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
  const channel = fetched?.isTextBased() ? fetched : null;
  const guild = (channel && !channel.isDMBased() ? channel.guild : null) ?? homeGuild();
  return buildCtx({ client, store, monarchId: MONARCH_ID, tasks, guild, channel });
}

/**
 * The server a DM decree acts on: HERALD_GUILD_ID if set, else the only server Herald is in,
 * else the server of the monarch's most recent in-server decree.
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

/** DMs the monarch. Returns false if the DM couldn't be delivered (e.g. DMs closed). */
async function tellMonarch(text: string, files: AttachmentBuilder[] = []): Promise<boolean> {
  try {
    const monarch = await client.users.fetch(MONARCH_ID);
    const parts = chunk(text);
    for (const [i, part] of parts.entries()) await monarch.send({ content: part, files: i === parts.length - 1 ? files : [] });
    return true;
  } catch {
    console.warn(`Could not DM the monarch:\n${text}`);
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

/**
 * Runs a decree. In a server the channel only ever sees reactions (✅ / ❌), and failure details go to the
 * monarch by DM. In a DM, failures are replied to right there. Anything a decree is meant to say is posted
 * by the generated code itself.
 */
async function handleCommand(message: Message, command: string): Promise<void> {
  const commandId = store.insertCommand(message.channelId, command);
  const pending = await message.react("⏳").catch(() => null);
  let result: { ok: boolean; text: string };
  try {
    const guild = message.guild ?? homeGuild();
    const channel = message.channel;
    const ctx = await buildCtx({ client, store, monarchId: MONARCH_ID, tasks, guild, channel, message, attribution: { commandId } });
    const attachments = await collectAttachments(message);
    let context = describeContext(message, guild, store, tasks.list());
    if (attachments.lines.length) context += `\nAttachments:\n${attachments.lines.join("\n")}`;
    result = await runAgent(command, context, { ctx, store, tasks, commandId }, attachments.blocks);
  } catch (err) {
    result = { ok: false, text: err instanceof Error ? err.message : String(err) };
  }
  store.finishCommand(commandId, result.ok ? "ok" : "error", result.text);
  await pending?.users.remove(client.user!.id).catch(() => {});
  await message.react(result.ok ? "✅" : "❌").catch(() => {});
  if (result.ok) return;
  if (message.inGuild()) {
    await tellMonarch(`❌ Decree #${commandId} failed: ${message.url}\n> ${command.slice(0, 300)}\n${result.text}`);
  } else {
    await replyInChunks(message, `❌ ${result.text}`);
  }
}

async function replyInChunks(message: Message, text: string, files: AttachmentBuilder[] = []): Promise<void> {
  const parts = chunk(text);
  for (const [i, part] of parts.entries()) {
    const payload = { content: part, files: i === parts.length - 1 ? files : [] };
    await (i === 0 ? message.reply(payload) : message.channel.isSendable() ? message.channel.send(payload) : null);
  }
}

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || message.author.id !== MONARCH_ID) return; // only the monarch may command the herald
  if (!message.inGuild() && !message.channel.isDMBased()) return;
  const command = extractCommand(message);
  if (command === null) return;

  // Built-in commands (and an empty message, which gets the help text). In a server they answer by DM.
  const builtin = handleBuiltin(command || "help", store, tasks);
  if (builtin) {
    const files = builtin.file ? [new AttachmentBuilder(Buffer.from(builtin.file.content), { name: builtin.file.name })] : [];
    if (message.inGuild()) {
      const sent = await tellMonarch(builtin.text, files);
      await message.react(sent ? "📬" : "❌").catch(() => {});
    } else {
      await replyInChunks(message, builtin.text, files).catch((err) => console.error("[dm reply failed]", err));
    }
    return;
  }
  await handleCommand(message, command);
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
    await tellMonarch(
      `On waking, ${failed.length} task(s) failed to restore:\n${failed.map((f) => `- ${f.row.id} ("${f.row.description}"): ${f.error}`).join("\n")}`,
    );
  }
});

// Generated code can leave stray promises or throw from callbacks; log it instead of dying.
process.on("unhandledRejection", (reason) => console.error("[unhandled rejection]", reason));
process.on("uncaughtException", (err) => console.error("[uncaught exception]", err));
client.on(Events.Error, (err) => console.error("[discord client error]", err));

await client.login(config.discordToken());
