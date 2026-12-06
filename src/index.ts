import { Client, Events, GatewayIntentBits, Partials, type Message } from "discord.js";
import { config } from "./config.ts";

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

/** Returns the command text if `message` addresses the bot, else null. */
function extractCommand(message: Message): string | null {
  const me = client.user;
  if (!me || !message.mentions.users.has(me.id)) return null;
  return message.content.replace(new RegExp(`<@!?${me.id}>`, "g"), "").trim();
}

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.inGuild()) return;
  const command = extractCommand(message);
  if (command === null) return;
  if (message.author.id !== MONARCH_ID) return; // only the monarch may command the herald

  await message.reply(`Hear ye: "${command}"`);
});

client.once(Events.ClientReady, (c) => {
  console.log(`Herald is ready as ${c.user.tag}`);
});

await client.login(config.discordToken());
