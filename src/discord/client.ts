import { Client, Events, GatewayCloseCodes, GatewayIntentBits, Partials, PresenceUpdateStatus } from "discord.js";
import { listenAsHerald } from "../court/listener-guard.ts";
import { log } from "../util/log.ts";

/**
 * The gateway intents Herald asks for, and what relies on each. Generated code can only see what
 * these let through, so a missing intent quietly empties a whole kind of event or cache. To give
 * decrees a new kind of event, add its intent here; privileged ones must also be switched on in the
 * developer portal (Bot → Privileged Gateway Intents) or login fails.
 */
export const INTENTS: { intent: GatewayIntentBits; privileged?: true; for: string }[] = [
  { intent: GatewayIntentBits.Guilds, for: "servers, channels, roles and threads" },
  { intent: GatewayIntentBits.GuildMessages, for: "messageCreate and friends in servers" },
  { intent: GatewayIntentBits.MessageContent, privileged: true, for: "the text of messages (commands, summaries, tallies)" },
  { intent: GatewayIntentBits.GuildMembers, privileged: true, for: "the member list, joins, leaves and member updates" },
  { intent: GatewayIntentBits.GuildMessageReactions, for: "reaction events" },
  { intent: GatewayIntentBits.GuildModeration, for: "ban and audit log events" },
  { intent: GatewayIntentBits.GuildVoiceStates, for: "voiceStateUpdate and member.voice (who is in which voice channel)" },
  { intent: GatewayIntentBits.GuildPresences, privileged: true, for: "presenceUpdate and member.presence (online status and activities)" },
  { intent: GatewayIntentBits.DirectMessages, for: "decrees and built-ins sent by DM" },
  { intent: GatewayIntentBits.GuildMessagePolls, for: "poll votes in servers (messagePollVoteAdd and messagePollVoteRemove)" },
  { intent: GatewayIntentBits.DirectMessagePolls, for: "poll votes in DMs" },
];

/** The names of the privileged intents, for the error shown when the portal hasn't enabled them. */
export function privilegedIntentNames(): string[] {
  return INTENTS.filter((i) => i.privileged).map((i) => GatewayIntentBits[i.intent]);
}

/**
 * The Discord client, with the intents and partials Herald and its generated code rely on (the poll partials let a
 * vote on a message from before a restart through). Herald logs in as invisible, so it shows as offline while still
 * receiving and sending everything. Interactions (button clicks, select menus, modals) need no intent.
 */
export function createClient(): Client {
  return new Client({
    intents: INTENTS.map((i) => i.intent),
    partials: [
      Partials.Message,
      Partials.Reaction,
      Partials.User,
      Partials.GuildMember,
      Partials.Channel,
      Partials.Poll,
      Partials.PollAnswer,
    ],
    presence: { status: PresenceUpdateStatus.Invisible },
  });
}

/**
 * Explains the one login failure that needs the developer portal: Discord closes the connection
 * (code 4014) when a privileged intent is requested but not switched on, and discord.js just stops.
 */
export function explainDisallowedIntents(client: Client): void {
  listenAsHerald(client, Events.ShardDisconnect, (event: { code: number }) => {
    if (event.code !== GatewayCloseCodes.DisallowedIntents) return;
    log.error(
      `Discord refused Herald's intents. In the developer portal, under Bot → Privileged Gateway Intents, ` +
        `turn on: ${privilegedIntentNames().join(", ")}. Then start Herald again.`,
    );
    process.exit(1);
  });
}
