import { Client, Events, GatewayIntentBits, Partials, type Message } from "discord.js";
import { describeContext, runAgent } from "./agent.ts";
import { config } from "./config.ts";
import { buildCtx, type TaskApi } from "./ctx.ts";
import { openDb, Store } from "./db.ts";

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildModeration,
  ],
  partials: [Partials.Message, Partials.Reaction],
});

const MONARCH_ID = config.monarchId();
const store = new Store(openDb(config.dbPath));
const tasks: TaskApi = { list: () => [], cancel: () => false };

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
    const result = await runAgent(command, describeContext(message, store, tasks.list()), { ctx, store, commandId });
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
    await message.reply("Yes, my liege?");
    return;
  }
  await handleCommand(message, command);
});

client.once(Events.ClientReady, (c) => {
  console.log(`Herald is ready as ${c.user.tag} (model ${config.model}, db ${config.dbPath})`);
});

await client.login(config.discordToken());
