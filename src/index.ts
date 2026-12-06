import "./env.ts"; // must run before anything reads process.env
import { AttachmentBuilder, Client, Events, GatewayIntentBits, Partials, type Message } from "discord.js";
import { describeContext, runAgent } from "./agent.ts";
import { handleBuiltin } from "./builtins.ts";
import { config } from "./config.ts";
import { buildCtx } from "./ctx.ts";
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
  onFailure: (row, error) => void tellMonarch(`Task ${row.id} ("${row.description}") was switched off after repeated failures: ${error}`),
});

/** Rebuilds a task's ctx at boot, pointing at the channel where it was created. */
async function restoreCtx(row: TaskRow) {
  const channelId = row.command_id ? store.getCommand(row.command_id)?.channel_id : undefined;
  const fetched = channelId ? await client.channels.fetch(channelId).catch(() => null) : null;
  const channel = fetched && fetched.isTextBased() && "guild" in fetched ? fetched : null;
  const guild = channel?.guild ?? client.guilds.cache.first() ?? null;
  return buildCtx({ client, store, monarchId: MONARCH_ID, tasks, guild, channel });
}

async function tellMonarch(text: string): Promise<void> {
  const monarch = await client.users.fetch(MONARCH_ID).catch(() => null);
  await monarch?.send(text).catch(() => console.warn(`Could not DM the monarch: ${text}`));
}

/** Returns the command text if `message` addresses the bot, else null. */
function extractCommand(message: Message): string | null {
  const me = client.user;
  if (!me || !message.mentions.users.has(me.id)) return null;
  return message.content.replace(new RegExp(`<@!?${me.id}>`, "g"), "").trim();
}

/** Discord caps messages at 2000 characters. */
function chunk(text: string, size = 1900): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [""];
}

async function handleCommand(message: Message<true>, command: string): Promise<void> {
  const commandId = store.insertCommand(message.channelId, command);
  const pending = await message.react("⏳").catch(() => null);
  await message.channel.sendTyping().catch(() => {});
  const typing = setInterval(() => message.channel.sendTyping().catch(() => {}), 8000);
  try {
    const ctx = await buildCtx({ client, store, monarchId: MONARCH_ID, tasks, guild: message.guild, channel: message.channel, message });
    const result = await runAgent(command, describeContext(message, store, tasks.list()), { ctx, store, tasks, commandId });
    store.finishCommand(commandId, result.ok ? "ok" : "error", result.text);
    const [first, ...rest] = chunk(result.text);
    await message.reply({ content: first, allowedMentions: { repliedUser: false } });
    for (const part of rest) await message.channel.send(part);
    await message.react(result.ok ? "✅" : "❌").catch(() => {});
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    store.finishCommand(commandId, "error", text);
    await message.reply(`Alas, my liege: ${text}`).catch(() => {});
  } finally {
    clearInterval(typing);
    await pending?.users.remove(client.user!.id).catch(() => {});
  }
}

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.inGuild()) return;
  const command = extractCommand(message);
  if (command === null) return;
  if (message.author.id !== MONARCH_ID) return; // only the monarch may command the herald
  if (!command) {
    await message.reply("Yes, my liege? (say `help` for my built-in commands)");
    return;
  }
  const builtin = handleBuiltin(command, store, tasks);
  if (builtin) {
    const files = builtin.file ? [new AttachmentBuilder(Buffer.from(builtin.file.content), { name: builtin.file.name })] : [];
    await message.reply({ content: builtin.text.slice(0, 2000), files, allowedMentions: { repliedUser: false } });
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
