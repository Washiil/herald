import { Client, GatewayIntentBits, Partials, PresenceUpdateStatus } from "discord.js";

/**
 * The Discord client, with the intents and partials Herald and its generated code rely on.
 * Herald logs in as invisible, so it shows as offline while still receiving and sending everything.
 */
export function createClient(): Client {
  return new Client({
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
    presence: { status: PresenceUpdateStatus.Invisible },
  });
}
