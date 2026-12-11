/**
 * Powers the monarch may grant a courtier, one by one, in the admin panel: each opens Discord calls beyond those every
 * courtier may make (rest-guard.ts), and a courtier granted none is held exactly as before. Whatever is granted, Herald
 * stays out of reach (as a member, its roles, its leaving a server), as do webhooks, blocked channels and Herald's own
 * tables, where the powers are kept: no power grants powers. Each is named, so the panel's checkboxes and what Claude is
 * told follow from this list; to add one, add an entry.
 */

import { ID, MEMBER } from "./routes.ts";

/** The member a call acts on, named for the guard (see Power.routes). */
const ACTED_ON = `(?<member>${MEMBER})`;
/** A route pattern matching all of a route, from its first character to its last. */
const anchored = (route: string) => new RegExp(`^${route}$`);

/** A message, in the channel named for the guard (see Power.routes), and a channel's messages, deleted in bulk. */
const MESSAGE = anchored(`/channels/(?<channel>${ID})/messages/${ID}`);
const BULK_DELETE = anchored(`/channels/(?<channel>${ID})/messages/bulk-delete`);
/** A pin: discord.js's route, and the older one Discord still serves. */
const PIN = anchored(`/channels/${ID}/(?:messages/)?pins/${ID}`);
const BAN = anchored(`/guilds/${ID}/bans/${ACTED_ON}`);
const ROLE = anchored(`/guilds/(?<guild>${ID})/roles/(?<role>${ID})`);
const MEMBER_ROLE = anchored(`/guilds/${ID}/members/${ACTED_ON}/roles/${ID}`);
const CHANNEL = anchored(`/channels/${ID}`);
const OVERWRITE = anchored(`/channels/${ID}/permissions/${ID}`);
/** A server's emoji, stickers and soundboard sounds, and one of them. */
const EXPRESSIONS = anchored(`/guilds/${ID}/(?:emojis|stickers|soundboard-sounds)`);
const EXPRESSION = anchored(`/guilds/${ID}/(?:emojis|stickers|soundboard-sounds)/${ID}`);

/** What the route a power matched names of the call (see Power.routes). */
export type Named = Partial<Record<"member" | "guild" | "role" | "channel", string>>;

export interface Power {
  /** How it's stored for each courtier granted it. Never rename one: a key the registry no longer knows is ignored. */
  key: string;
  /** Its checkbox in the panel. */
  label: string;
  /** What Claude is told it lets the courtier do. */
  about: string;
  /** Shown beside its checkbox: what granting it risks beyond what it says. */
  warning?: string;
  /**
   * The calls it opens: a method and an anchored route pattern, as discord.js sends them. What a pattern names is held
   * whatever is granted (rest-guard.ts), and refused where it can't be told: its `member`, the member the call acts on, is
   * never Herald; its `role`, in server `guild`, never a role Herald has; and its `channel` is a server's, never a DM.
   */
  routes: [method: string, route: RegExp][];
  /** The fields of a member edit it opens, beside the nickname, timeout and voice every courtier may change. */
  memberFields?: string[];
  /** Whether its `member` is never the monarch either. */
  sparesMonarch?: boolean;
}

export const POWERS: readonly Power[] = [
  {
    key: "delete-messages",
    label: "Delete messages",
    about:
      "Delete anyone's messages, the monarch's included, one at a time or in bulk (message.delete(), channel.bulkDelete()), in the server's channels and threads, never in a DM.",
    routes: [
      ["DELETE", MESSAGE],
      ["POST", BULK_DELETE],
    ],
  },
  {
    key: "pins",
    label: "Pin messages",
    about: "Pin and unpin messages (message.pin(), message.unpin()).",
    routes: [
      ["PUT", PIN],
      ["DELETE", PIN],
    ],
  },
  {
    key: "kick",
    label: "Kick members",
    about: "Kick members (member.kick()), but never the monarch, nor Herald.",
    routes: [["DELETE", anchored(`/guilds/${ID}/members/${ACTED_ON}`)]],
    sparesMonarch: true,
  },
  {
    key: "ban",
    label: "Ban members",
    about:
      "Ban and unban members, one at a time (member.ban(), guild.bans.create() and remove(); not guild.bans.bulkCreate()), but never the monarch, nor Herald.",
    routes: [
      ["PUT", BAN],
      ["DELETE", BAN],
    ],
    sparesMonarch: true,
  },
  {
    key: "roles",
    label: "Manage roles",
    about:
      "Create, edit and delete roles, and give members roles and take them away (guild.roles.create(), role.edit(), role.delete(), member.roles.add() and remove(), member.edit({ roles })), but never give Herald a role or take one from it, nor edit or delete a role Herald has, nor reorder roles: role.setPosition() and a position in role.edit() are refused, and so is a position in guild.roles.create(), after the role is made, so create one without a position.",
    warning:
      "It has no ceiling: a courtier with it can give themselves any role, an administrator's included, and then do anything in Discord themselves, outside Herald.",
    // Not reordering (PATCH /guilds/:id/roles): discord.js lists every role there, Herald's too, so it couldn't spare them.
    // Refused, a role.edit() with a position fails before anything is sent, where it would otherwise move the role first;
    // guild.roles.create() with a position makes the role, then reorders, so it fails with the role made.
    routes: [
      ["POST", anchored(`/guilds/${ID}/roles`)],
      ["PATCH", ROLE],
      ["DELETE", ROLE],
      ["PUT", MEMBER_ROLE],
      ["DELETE", MEMBER_ROLE],
    ],
    memberFields: ["roles"],
  },
  {
    key: "channels",
    label: "Manage channels",
    about:
      "Create, edit and delete channels and threads, and their permission overwrites (guild.channels.create(), channel.edit(), channel.delete(), channel.permissionOverwrites.edit() and delete()), but not reorder them: channel.setPosition(), and a position in channel.edit(), are refused.",
    // Not reordering (PATCH /guilds/:id/channels): its body moves channels the blocked-channel guard can't see.
    routes: [
      ["POST", anchored(`/guilds/${ID}/channels`)],
      ["PATCH", CHANNEL],
      ["DELETE", CHANNEL],
      ["PUT", OVERWRITE],
      ["DELETE", OVERWRITE],
    ],
  },
  {
    key: "server",
    label: "Edit the server",
    about:
      "Edit the server's name, icon, banner, description and other settings (guild.edit(), guild.setIcon(), …), and create, edit and delete its emoji, stickers and soundboard sounds.",
    routes: [
      ["PATCH", anchored(`/guilds/${ID}`)],
      ["POST", EXPRESSIONS],
      ["PATCH", EXPRESSION],
      ["DELETE", EXPRESSION],
    ],
  },
];

/** The registry's powers among `keys` (as stored for a courtier), in its order: a key it no longer knows is ignored. */
export function grantedPowers(keys: readonly string[]): Power[] {
  return POWERS.filter((power) => keys.includes(power.key));
}

/** The first of `powers` that opens this call (method in capitals), and what its route names; null if none does. */
export function powerFor(method: string, route: string, powers: readonly Power[]): { power: Power; named: Named } | null {
  for (const power of powers) {
    for (const [opened, pattern] of power.routes) {
      const match = opened === method ? route.match(pattern) : null;
      if (match) return { power, named: match.groups ?? {} };
    }
  }
  return null;
}
