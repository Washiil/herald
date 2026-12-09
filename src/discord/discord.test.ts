import { expect, test } from "bun:test";
import { Collection } from "discord.js";
import { resolveChannel } from "./channels.ts";
import { allMembers, FULL_FETCH_TTL_MS, findMember, memberNames, resolveMember } from "./members.ts";
import { sendInChunks } from "./messages.ts";

function member(id: string, username: string, nickname: string | null = null) {
  return { id, nickname, displayName: nickname ?? username, user: { username, globalName: null } } as any;
}

let guildIds = 0;

/** A guild whose full fetch returns `members` (or throws `fullFetchError`) and counts how often it ran. */
function fakeGuild(members: any[], { cached = members, fullFetchError }: { cached?: any[]; fullFetchError?: Error } = {}) {
  const all = new Collection(members.map((m) => [m.id, m]));
  const guild = {
    id: `guild-${++guildIds}`, // allMembers remembers full fetches per guild id
    fullFetches: 0,
    members: {
      cache: new Collection(cached.map((m) => [m.id, m])),
      fetch: async (id?: string) => {
        if (id === undefined) {
          guild.fullFetches++;
          if (fullFetchError) throw fullFetchError;
          return all;
        }
        const m = all.get(id);
        if (!m) throw new Error("Unknown Member");
        return m;
      },
    },
  };
  return guild as any;
}

test("memberNames lowercases every name and skips missing ones", () => {
  expect(memberNames(member("1", "Zed", "Zeddy"))).toEqual(["zed", "zeddy", "zeddy"]);
});

test("findMember ranks exact, prefix and substring matches, and resolves ids and mentions", async () => {
  const guild = fakeGuild([
    member("100000000000000001", "uzed"),
    member("100000000000000002", "zedediah"),
    member("100000000000000003", "zed"),
  ]);
  expect((await findMember(guild, "@zed")).map((m) => m.user.username)).toEqual(["zed", "zedediah", "uzed"]);
  expect((await findMember(guild, "<@!100000000000000002>"))[0]!.user.username).toBe("zedediah");
  expect(await findMember(guild, "100000000000000009")).toEqual([]);
});

test("callers asking for every member at once share one full fetch", async () => {
  const guild = fakeGuild([member("1", "zed")]);
  const results = await Promise.all([allMembers(guild, 0), allMembers(guild, 0), findMember(guild, "zed")]);
  expect(guild.fullFetches).toBe(1);
  expect(results[0]).toBe(results[1]);
  expect(results[2].map((m) => m.id)).toEqual(["1"]);
  const failing = fakeGuild([], { fullFetchError: new Error("rate limited") });
  await Promise.all([allMembers(failing, 0), allMembers(failing, 0)]);
  expect(failing.fullFetches).toBe(1);
  await allMembers(failing, 1); // a failed fetch isn't remembered: the next caller tries again
  expect(failing.fullFetches).toBe(2);
});

test("allMembers fetches the full list at most once per TTL and serves the cache in between", async () => {
  const guild = fakeGuild([member("1", "zed")]);
  await allMembers(guild, 0);
  await allMembers(guild, FULL_FETCH_TTL_MS - 1);
  expect(guild.fullFetches).toBe(1);
  await allMembers(guild, FULL_FETCH_TTL_MS);
  expect(guild.fullFetches).toBe(2);
});

test("allMembers and findMember fall back to the cache when the full fetch is refused", async () => {
  const guild = fakeGuild([], { cached: [member("1", "zed")], fullFetchError: new Error("rate limited") });
  expect([...(await allMembers(guild)).keys()]).toEqual(["1"]);
  expect((await findMember(guild, "zed")).map((m) => m.id)).toEqual(["1"]);
  expect(guild.fullFetches).toBe(2); // a refused fetch isn't remembered, so the next lookup tries again
});

test("resolveMember picks one member or explains why it can't", async () => {
  const zed = member("1", "zed");
  const zedediah = member("2", "zedediah");
  expect(await resolveMember("nobody", async () => [])).toBe(`I can't find anyone called "nobody".`);
  expect(await resolveMember("@zed", async () => [zedediah, zed])).toBe(zed);
  expect(await resolveMember("ze", async () => [zed, zedediah])).toContain('"ze" could be zed (@zed), zedediah (@zedediah)');
});

test("sendInChunks attaches files only to the last chunk", async () => {
  const sent: { content: number; files: number; index: number }[] = [];
  const file = {} as any;
  await sendInChunks(
    "x".repeat(4000),
    [file],
    async (p, index) => void sent.push({ content: p.content.length, files: p.files.length, index }),
  );
  expect(sent).toEqual([
    { content: 1900, files: 0, index: 0 },
    { content: 1900, files: 0, index: 1 },
    { content: 200, files: 1, index: 2 },
  ]);
});

test("resolveChannel takes mentions, ids and exact names, and explains misses", () => {
  const channels = new Collection([
    ["100000000000000001", { id: "100000000000000001", name: "general" }],
    ["100000000000000002", { id: "100000000000000002", name: "Staff" }],
    ["100000000000000003", { id: "100000000000000003", name: "memes" }],
    ["100000000000000004", { id: "100000000000000004", name: "memes" }],
  ]);
  const guild = { channels: { cache: channels } } as any;
  expect(resolveChannel(guild, "<#100000000000000001>")).toEqual({ id: "100000000000000001", name: "general" });
  expect(resolveChannel(guild, "100000000000000009")).toEqual({ id: "100000000000000009", name: null }); // unseen ids are fine
  expect(resolveChannel(guild, "#staff")).toEqual({ id: "100000000000000002", name: "Staff" });
  expect(resolveChannel(guild, "general")).toEqual({ id: "100000000000000001", name: "general" });
  expect(resolveChannel(guild, "#memes")).toContain("There are 2 channels called #memes");
  expect(resolveChannel(guild, "#nope")).toBe("I can't find a channel called #nope.");
  expect(resolveChannel(null, "#general")).toContain("Use its #mention or id");
  expect(resolveChannel(null, "<#100000000000000001>")).toEqual({ id: "100000000000000001", name: null });
});
