import { expect, test } from "bun:test";
import { REST, Routes } from "discord.js";
import { installModerationLog } from "../discord/moderation-log.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
import {
  acting,
  ChannelBlockedError,
  CourtierForbiddenError,
  checkCourtierSql,
  courtierDenial,
  grantedPowers,
  installRestGuard,
  POWERS,
  type Requester,
  RouteRefusedError,
  routeAsWritten,
} from "./index.ts";

const COURTIER: Requester = { id: "40", role: "courtier", name: "Colden" };
/**
 * Herald is 555, its application 556, and in server 1 it has role 301 (and @everyone, 1, as Discord's cache says it has);
 * the monarch is 777. Member 2, role 300, the server's channels 10 and 11 and thread 15 in 10, message 20; a DM, 80.
 */
const HERALD = "555";
const APPLICATION = "556";
const MONARCH = "777";
const MONARCH_REQUESTER: Requester = { id: MONARCH, role: "monarch", name: "Queen" };
const heraldMayHaveRole = (guild: string, role: string) => guild === "1" && (role === "301" || role === "1");
const isGuildChannel = (channel: string) => ["10", "11", "15"].includes(channel);
const EVERY_POWER = POWERS.map((power) => power.key);

type Call = [method: string, route: string, body?: unknown];

/** Why a courtier granted the powers `keys` may not make `call`, or null if they may. */
const denial = (keys: string[], [method, fullRoute, body]: Call) =>
  courtierDenial(
    { method, fullRoute, body },
    { heraldId: HERALD, monarchId: MONARCH, powers: () => grantedPowers(keys), heraldMayHaveRole, isGuildChannel },
  );

/** The calls each power opens, as discord.js sends them (what sends each, beside it). */
const OPENS: Record<string, Call[]> = {
  "delete-messages": [
    ["DELETE", Routes.channelMessage("10", "20")], // message.delete(), channel.messages.delete(), a bulkDelete() of one
    ["DELETE", Routes.channelMessage("15", "20")], // in a thread
    ["POST", Routes.channelBulkDelete("10"), { messages: ["20", "21"] }], // channel.bulkDelete()
  ],
  pins: [
    ["PUT", Routes.channelMessagesPin("10", "20")], // message.pin()
    ["DELETE", Routes.channelMessagesPin("10", "20")], // message.unpin()
    ["PUT", Routes.channelPin("10", "20")], // the older route, which Discord still serves
    ["DELETE", Routes.channelPin("10", "20")],
  ],
  kick: [["DELETE", Routes.guildMember("1", "2")]], // member.kick(), guild.members.kick()
  ban: [
    ["PUT", Routes.guildBan("1", "2"), { delete_message_seconds: 60 }], // member.ban(), guild.bans.create()
    ["DELETE", Routes.guildBan("1", "2")], // guild.bans.remove()
  ],
  roles: [
    ["POST", Routes.guildRoles("1"), { name: "x" }], // guild.roles.create()
    ["PATCH", Routes.guildRole("1", "300"), { name: "y" }], // role.edit()
    ["DELETE", Routes.guildRole("1", "300")], // role.delete()
    ["PATCH", Routes.guildRole("1", "1"), { permissions: "0" }], // @everyone's, which Herald has too
    ["PUT", Routes.guildMemberRole("1", "2", "300")], // member.roles.add(role), guild.members.addRole()
    ["DELETE", Routes.guildMemberRole("1", "2", "300")], // member.roles.remove(role)
    ["PUT", Routes.guildMemberRole("1", MONARCH, "300")], // the monarch's too
    ["PATCH", Routes.guildMember("1", "2"), { roles: ["300"] }], // member.roles.set(), member.roles.add([...])
    ["PATCH", Routes.guildMember("1", MONARCH), { roles: [], nick: "x" }], // member.edit({ roles, nick })
  ],
  channels: [
    ["POST", Routes.guildChannels("1"), { name: "x" }], // guild.channels.create()
    ["PATCH", Routes.channel("10"), { name: "y" }], // channel.edit(), channel.permissionOverwrites.set()
    ["DELETE", Routes.channel("10")], // channel.delete()
    ["PUT", Routes.channelPermission("10", "2"), { type: 1, deny: "2048" }], // channel.permissionOverwrites.edit()
    ["DELETE", Routes.channelPermission("10", "300")], // channel.permissionOverwrites.delete()
  ],
  server: [
    ["PATCH", Routes.guild("1"), { name: "K" }], // guild.edit(), guild.setName(), guild.setIcon()
    ["POST", Routes.guildEmojis("1"), { name: "e" }], // guild.emojis.create()
    ["PATCH", Routes.guildEmoji("1", "901"), { name: "e2" }], // emoji.edit()
    ["DELETE", Routes.guildEmoji("1", "901")], // emoji.delete()
    ["POST", Routes.guildStickers("1")], // guild.stickers.create()
    ["PATCH", Routes.guildSticker("1", "951"), { name: "s" }], // guild.stickers.edit()
    ["DELETE", Routes.guildSticker("1", "951")], // guild.stickers.delete()
    ["POST", Routes.guildSoundboardSounds("1")], // guild.soundboardSounds.create()
    ["PATCH", Routes.guildSoundboardSound("1", "961"), { name: "s" }], // guild.soundboardSounds.edit()
    ["DELETE", Routes.guildSoundboardSound("1", "961")], // guild.soundboardSounds.delete()
  ],
};

/** Calls no power opens, whatever is granted. */
const NEVER: Call[] = [
  // Herald as a member, by @me (as written, or as discord.js's Routes encode it) or by its id: its nickname, timeout, voice, roles.
  ["PATCH", Routes.guildMember("1", "@me"), { nick: "x" }], // guild.members.editMe()
  ["PATCH", Routes.guildMember("1"), { roles: [] }],
  ["PATCH", Routes.guildMember("1", HERALD), { roles: [], communication_disabled_until: null }],
  ["PATCH", Routes.guildCurrentMemberNickname("1"), { nick: "x" }],
  ["PATCH", Routes.guildVoiceState("1"), { suppress: false }],
  ["PUT", Routes.guildMemberRole("1", HERALD, "300")],
  ["DELETE", Routes.guildMemberRole("1", "@me", "301")],
  // A role Herald has, changed or deleted, or moved: discord.js lists every role in a reorder, Herald's too.
  ["PATCH", Routes.guildRole("1", "301"), { permissions: "0" }],
  ["DELETE", Routes.guildRole("1", "301")],
  ["PATCH", Routes.guildRoles("1"), ["1", "300", "301"].map((id, position) => ({ id, position }))], // role.setPosition()
  // Herald put out of the server: leaving, a kick or ban, a bulk ban, a prune, its integration, the server itself.
  ["DELETE", Routes.userGuild("1")], // guild.leave()
  ["DELETE", "/users/%40me/guilds/1"],
  ["DELETE", Routes.guildMember("1", HERALD)],
  ["DELETE", Routes.guildMember("1", "@me")],
  ["DELETE", Routes.guildMember("1")],
  ["PUT", Routes.guildBan("1", HERALD)],
  ["POST", Routes.guildBulkBan("1"), { user_ids: ["2"] }], // guild.bans.bulkCreate()
  ["POST", Routes.guildPrune("1"), { days: 7 }], // guild.members.prune()
  ["DELETE", Routes.guildIntegration("1", "5")],
  ["DELETE", Routes.guild("1")],
  // The monarch kicked or banned.
  ["DELETE", Routes.guildMember("1", MONARCH)],
  ["PUT", Routes.guildBan("1", MONARCH)],
  // Herald's own user and application.
  ["PATCH", Routes.user(), { username: "x" }],
  ["PATCH", Routes.currentApplication(), { description: "x" }],
  // Webhooks: making one (following a channel makes one too), reading them, or using one but as every courtier may.
  ["POST", Routes.channelWebhooks("10"), { name: "x" }],
  ["POST", Routes.channelFollowers("10"), { webhook_channel_id: "11" }],
  ["GET", Routes.channelWebhooks("10")],
  ["DELETE", Routes.webhookMessage(APPLICATION, "itok", "@original")], // interaction.deleteReply()
  ["PATCH", Routes.webhook("77", "tok"), { name: "x" }],
  // Reordering channels: the blocked-channel guard can't follow what its body moves.
  ["PATCH", Routes.guildChannels("1"), [{ id: "10", position: 0, parent_id: "12" }]], // channel.setPosition(), setPositions()
  // Deleting messages in a DM (Herald's own there, its notices to the monarch say), or in a channel not known to be a server's.
  ["DELETE", Routes.channelMessage("80", "81")],
  ["POST", Routes.channelBulkDelete("80"), { messages: ["81", "82"] }],
  ["DELETE", Routes.channelMessage("99", "20")],
  // What no power names: others' reactions, the server's safety and onboarding, a member's flags.
  ["DELETE", Routes.channelMessageAllReactions("10", "20")],
  ["DELETE", Routes.channelMessageUserReaction("10", "20", "x", "2")],
  ["POST", Routes.guildMFA("1"), { level: 1 }],
  ["PATCH", Routes.guildWelcomeScreen("1"), { enabled: true }],
  ["PATCH", Routes.guildMember("1", "2"), { flags: 1 }],
];

test("the registry: one entry per key, each route anchored at both ends, and naming the member any route on one acts on", () => {
  expect(new Set(EVERY_POWER).size).toBe(POWERS.length);
  expect(Object.keys(OPENS)).toEqual(EVERY_POWER); // every power is checked below
  for (const { key, routes } of POWERS) {
    for (const [method, { source }] of routes) {
      // Anchored, so a route only ever matches whole; and a member named, so the guard keeps Herald (and the monarch) out of reach.
      expect([key, method, source.startsWith("^") && source.endsWith("$")]).toEqual([key, method, true]);
      if (/\b(members|bans)\b/.test(source)) expect([key, method, source.includes("(?<member>")]).toEqual([key, method, true]);
    }
  }
});

test("each power opens exactly its own calls, as discord.js sends them, and nothing more", () => {
  const calls = [...Object.values(OPENS).flat(), ...NEVER];
  for (const key of EVERY_POWER) {
    for (const call of calls) {
      const [method, route] = call;
      expect([key, method, route, denial([key], call) === null]).toEqual([key, method, route, OPENS[key]!.includes(call)]);
    }
  }
});

test("no power opens what stays the monarch's, every one granted at once", () => {
  for (const call of NEVER) expect([call[0], call[1], denial(EVERY_POWER, call)]).toEqual([call[0], call[1], expect.any(String)]);
});

test("a courtier granted no powers, or only ones the registry doesn't know, is held exactly as before, refusals worded alike", () => {
  // As courtierDenial named them before there were powers: a member edit, Herald, a webhook by what it did, and any other
  // call by its method and route.
  const BEFORE: Record<string, string> = {
    [`PATCH ${Routes.guildMember("1", "2")}`]: "changing a member's roles or anything but their nickname, timeout or voice state",
    [`PATCH ${Routes.guildMember("1", MONARCH)}`]: "changing a member's roles or anything but their nickname, timeout or voice state",
    [`PATCH ${Routes.guildMember("1", "@me")}`]: "changing Herald",
    [`PATCH ${Routes.guildMember("1")}`]: "changing Herald",
    [`PATCH ${Routes.guildMember("1", HERALD)}`]: "changing Herald",
    [`GET ${Routes.channelWebhooks("10")}`]: "reading webhooks",
    [`DELETE ${Routes.webhookMessage(APPLICATION, "itok", "@original")}`]: `DELETE /webhooks/${APPLICATION}`,
    [`PATCH ${Routes.webhook("77", "tok")}`]: "PATCH /webhooks/77",
  };
  const scopes = [{ heraldId: HERALD }, { heraldId: HERALD, monarchId: MONARCH, heraldMayHaveRole, isGuildChannel, powers: () => [] }];
  for (const [method, fullRoute, body] of [...Object.values(OPENS).flat(), ...NEVER]) {
    const before = BEFORE[`${method} ${fullRoute}`] ?? `${method} ${fullRoute}`;
    for (const scope of scopes) {
      expect([method, fullRoute, courtierDenial({ method, fullRoute, body }, scope)]).toEqual([method, fullRoute, before]);
    }
    expect([method, fullRoute, denial(["summon-dragons"], [method, fullRoute, body])]).toEqual([method, fullRoute, before]);
  }
  expect(grantedPowers(["summon-dragons", "kick", "kick"]).map((power) => power.key)).toEqual(["kick"]);
});

test("kicks and bans never reach the monarch, and no power reaches Herald or a role it has: the refusal says which", () => {
  expect(denial(["kick"], ["DELETE", Routes.guildMember("1", MONARCH)])).toBe("using the kick power on the monarch");
  expect(denial(["ban"], ["PUT", Routes.guildBan("1", MONARCH)])).toBe("using the ban power on the monarch");
  expect(denial(["ban"], ["DELETE", Routes.guildBan("1", MONARCH)])).toBe("using the ban power on the monarch");
  // Herald by its id, by @me as discord.js's Routes encode it (%40me), and as written.
  for (const route of [Routes.guildMember("1", HERALD), Routes.guildMember("1", "@me"), Routes.guildMember("1")]) {
    expect(denial(EVERY_POWER, ["DELETE", route])).toBe("using the kick power on Herald");
    expect(denial(EVERY_POWER, ["PATCH", route, { roles: [] }])).toBe("changing Herald");
  }
  expect(denial(EVERY_POWER, ["PUT", Routes.guildBan("1", HERALD)])).toBe("using the ban power on Herald");
  expect(denial(EVERY_POWER, ["PUT", Routes.guildMemberRole("1", HERALD, "300")])).toBe("using the roles power on Herald");
  expect(denial(EVERY_POWER, ["DELETE", Routes.guildMemberRole("1", "@me", "301")])).toBe("using the roles power on Herald");
  expect(denial(["roles"], ["PATCH", Routes.guildRole("1", "301"), {}])).toBe("using the roles power on a role that may be Herald's");
  expect(denial(["roles"], ["DELETE", Routes.guildRole("1", "301")])).toBe("using the roles power on a role that may be Herald's");
  // A member edit names the fields that stay closed to a courtier whose powers open some, rather than roles.
  expect(denial(["roles"], ["PATCH", Routes.guildMember("1", "2"), { roles: [], flags: 1 }])).toBe("changing a member's flags");
});

test("deleting messages reaches a server's channels and threads, never a DM nor a channel not known to be a server's", () => {
  const remove = (channel: string): Call => ["DELETE", Routes.channelMessage(channel, "20")];
  for (const channel of ["10", "15"]) expect([channel, denial(["delete-messages"], remove(channel))]).toEqual([channel, null]);
  for (const channel of ["80", "99"]) {
    const refused = "using the delete-messages power in a channel not known to be a server's (if it is, fetch it first)";
    expect([channel, denial(["delete-messages"], remove(channel))]).toEqual([channel, refused]);
    expect([channel, denial(["delete-messages"], ["POST", Routes.channelBulkDelete(channel), { messages: ["20", "21"] }])]).toEqual([
      channel,
      refused,
    ]);
  }
});

test("what a power acts on that can't be told is refused: who the monarch is, Herald's roles, whether a channel is a server's", () => {
  const unknowing = (keys: string[], [method, fullRoute, body]: Call) =>
    courtierDenial({ method, fullRoute, body }, { heraldId: HERALD, powers: () => grantedPowers(keys) });
  expect(unknowing(["kick"], ["DELETE", Routes.guildMember("1", "2")])).toBe("using the kick power on the monarch");
  expect(unknowing(["roles"], ["PATCH", Routes.guildRole("1", "300"), {}])).toBe("using the roles power on a role that may be Herald's");
  expect(unknowing(["roles"], ["PATCH", Routes.guildRole("1", "1"), {}])).toBeNull(); // @everyone, which no power is held from
  expect(unknowing(["delete-messages"], ["DELETE", Routes.channelMessage("10", "20")])).toBe(
    "using the delete-messages power in a channel not known to be a server's (if it is, fetch it first)",
  );
});

test("on discord.js's real request path, a courtier's call reaches Discord only if a power granted them opens it when it's made", async () => {
  class PowersRest extends REST {}
  const seen: string[] = [];
  const makeRequest = async (url: string, init: { method?: string }) => {
    seen.push(`${init.method} ${new URL(url).pathname.replace("/api/v10", "")}`);
    return new Response(null, { status: 204 });
  };
  const rest = new PowersRest({ makeRequest: makeRequest as never, retries: 0 }).setToken("x");
  const granted = new Map<string, string[]>();
  const asked: string[] = [];
  const powersOf = (id: string) => {
    asked.push(id);
    return granted.get(id) ?? [];
  };
  installRestGuard(rest, { heraldId: () => HERALD, monarchId: MONARCH, powersOf, heraldMayHaveRole, isGuildChannel });
  const kick = (member: string, who = COURTIER) => acting.run(who, () => rest.delete(Routes.guildMember("1", member)));
  const ban = () => acting.run(COURTIER, () => rest.put(Routes.guildBan("1", "2")));
  const refused = (call: Promise<unknown>, what: string, power?: string) =>
    expect(call).rejects.toThrow(new CourtierForbiddenError(what, power).message);

  await refused(kick("2"), "DELETE /guilds/1/members/2", "kick"); // none granted: the refusal names the power that would do
  granted.set(COURTIER.id, ["kick", "summon-dragons"]); // a key the registry doesn't know is ignored
  await kick("2");
  await refused(kick(MONARCH), "using the kick power on the monarch"); // no power would: no power named
  await refused(kick("@me"), "using the kick power on Herald");
  await expect(kick(`0${MONARCH}`)).rejects.toBeInstanceOf(RouteRefusedError); // the monarch to Discord, led by a zero
  await refused(ban(), "PUT /guilds/1/bans/2", "ban"); // a power not granted
  granted.set(COURTIER.id, []); // revoked
  await refused(kick("3"), "DELETE /guilds/1/members/3", "kick");
  await kick(MONARCH, MONARCH_REQUESTER); // the monarch's own calls are no business of the powers
  expect(seen).toEqual(["DELETE /guilds/1/members/2", `DELETE /guilds/1/members/${MONARCH}`]);
  // The powers are looked up only for a call the allowlist doesn't open, once each: never for a post.
  asked.length = 0;
  await acting.run(COURTIER, () => rest.post(Routes.channelMessages("10"), { body: { content: "hear ye" } }));
  await refused(kick("4"), "DELETE /guilds/1/members/4", "kick");
  expect(asked).toEqual([COURTIER.id]);
});

test("a refusal names the power that would let the call through, which the monarch grants, and only then; others read as ever", async () => {
  class HintedRest {
    async queueRequest(_req: { method: string; fullRoute: string; body?: unknown }) {
      return "ok";
    }
  }
  const rest = new HintedRest();
  installRestGuard(rest, { heraldId: () => HERALD, monarchId: MONARCH, powersOf: () => [], heraldMayHaveRole, isGuildChannel });
  const refusal = ([method, fullRoute, body]: Call) =>
    acting
      .run(COURTIER, () => rest.queueRequest({ method, fullRoute, body }))
      .then(
        () => "made",
        (err: Error) => err.message,
      );
  for (const [key, calls] of Object.entries(OPENS)) {
    for (const call of calls) {
      expect([call[0], call[1], await refusal(call)]).toEqual([
        call[0],
        call[1],
        new CourtierForbiddenError(denial([], call)!, key).message,
      ]);
    }
  }
  for (const call of NEVER) {
    expect([call[0], call[1], await refusal(call)]).toEqual([call[0], call[1], new CourtierForbiddenError(denial([], call)!).message]);
  }
  expect(new CourtierForbiddenError("DELETE /guilds/1/members/2", "kick").message).toBe(
    "Courtiers may not do that (DELETE /guilds/1/members/2) without the kick power, which the monarch grants in the admin panel.",
  );
});

test("whatever is granted, blocked channels stay closed, and no courtier's code can grant powers", async () => {
  class BlockedRest {
    calls: string[] = [];
    async queueRequest(req: { method: string; fullRoute: string; body?: unknown }) {
      this.calls.push(`${req.method} ${req.fullRoute}`);
      return "ok";
    }
  }
  const rest = new BlockedRest();
  /** Channel 10 is blocked, as is category 12, which holds channel 11. */
  const isBlockedChannel = (id: string) => id === "10" || id === "12" || id === "11";
  installRestGuard(rest, { isBlockedChannel, heraldId: () => HERALD, monarchId: MONARCH, powersOf: () => EVERY_POWER });
  const blocked: Call[] = [
    ["DELETE", Routes.channelMessage("10", "20")],
    ["POST", Routes.channelBulkDelete("10"), { messages: ["20", "21"] }],
    ["PUT", Routes.channelMessagesPin("10", "20")],
    ["PATCH", Routes.channel("10"), { name: "open" }],
    ["DELETE", Routes.channel("11")], // a channel in a blocked category
    ["PUT", Routes.channelPermission("10", "2"), { type: 1, allow: "1024" }],
    ["PATCH", Routes.channel("30"), { parent_id: "12" }], // moving an open channel into a blocked category
    ["POST", Routes.guildChannels("1"), { name: "x", parent_id: "12" }], // making one there
    // ...the category's id led by a zero, which Discord may read as it, or as JSON sends a number
    ["PATCH", Routes.channel("30"), { parent_id: "012" }],
    ["POST", Routes.guildChannels("1"), { name: "x", parent_id: 12 }],
    // The server's own channels pointed at a blocked one: guild.setSystemChannel(), setRulesChannel(), setAFKChannel()...
    ...["system_channel_id", "rules_channel_id", "public_updates_channel_id", "safety_alerts_channel_id", "afk_channel_id"].map(
      (field): Call => ["PATCH", Routes.guild("1"), { [field]: "10" }],
    ),
  ];
  for (const [method, fullRoute, body] of blocked) {
    await expect(acting.run(COURTIER, () => rest.queueRequest({ method, fullRoute, body }))).rejects.toBeInstanceOf(ChannelBlockedError);
  }
  expect(rest.calls).toEqual([]);
  await acting.run(COURTIER, () => rest.queueRequest({ method: "PATCH", fullRoute: Routes.guild("1"), body: { afk_channel_id: "30" } }));
  expect(rest.calls).toEqual(["PATCH /guilds/1"]); // an open one is the server power's to set
  // A courtier's powers are kept on the court's own rows, which their code's SQL never touches.
  expect(() => checkCourtierSql(`UPDATE courtiers SET powers = '["kick"]' WHERE user_id = '40'`)).toThrow(CourtierForbiddenError);
});

test("a kick a power let through is logged with the decree or task behind it; one refused never is", async () => {
  class ModeratedRest {
    async queueRequest(_req: { method: string; fullRoute: string }) {
      return "ok";
    }
  }
  const rest = new ModeratedRest();
  // As Herald's hooks install them: the moderation log first, then the guard around it.
  installModerationLog(rest);
  installRestGuard(rest, { heraldId: () => HERALD, monarchId: MONARCH, powersOf: () => ["kick"] });
  const lines: string[] = [];
  const off = bus.on("log", (line) => void lines.push(`${line.level} [${line.scope}] ${line.text}`));
  const call = (scope: string, method: string, fullRoute: string) =>
    workScope.run(scope, () => acting.run(COURTIER, () => rest.queueRequest({ method, fullRoute }))).catch(() => "refused");
  try {
    expect(await call("task t0k1", "DELETE", Routes.guildMember("1", "2"))).toBe("ok");
    expect(await call("task t0k1", "DELETE", Routes.guildMember("1", MONARCH))).toBe("refused");
    expect(await call("cmd 12", "PUT", Routes.guildBan("1", "2"))).toBe("refused"); // no ban power
  } finally {
    off();
  }
  expect(lines).toEqual(["info [task t0k1] kick <@2>"]);
});

test("a long route is decided at once: every power's pattern is anchored and reads it once", () => {
  const long = "1".repeat(100_000);
  const started = performance.now();
  for (const route of [
    `/guilds/1/members/${long}x`,
    `/guilds/1/members/${long}/roles/${long}/x`,
    `/guilds/${long}/roles/${long}x`,
    `/channels/${long}/messages/pins/${long}x`,
    `/channels/${long}/permissions/${long}/x`,
    `/guilds/${long}/soundboard-sounds/${long}x`,
  ]) {
    expect(routeAsWritten(route)).toBe(true);
    for (const method of ["PUT", "PATCH", "DELETE", "POST"]) expect(denial(EVERY_POWER, [method, route])).toBe(`${method} ${route}`);
  }
  expect(performance.now() - started).toBeLessThan(250); // a pattern that backtracked would take seconds here
});
