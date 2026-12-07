import { expect, test } from "bun:test";
import { Collection } from "discord.js";
import { resolveChannel } from "./channels.ts";
import { findMember, memberNames, resolveMember } from "./members.ts";
import { sendInChunks } from "./messages.ts";

function member(id: string, username: string, nickname: string | null = null) {
  return { id, nickname, displayName: nickname ?? username, user: { username, globalName: null } } as any;
}

function fakeGuild(members: any[]) {
  const all = new Collection(members.map((m) => [m.id, m]));
  return {
    members: {
      fetch: async (id?: string) => {
        if (id === undefined) return all;
        const m = all.get(id);
        if (!m) throw new Error("Unknown Member");
        return m;
      },
    },
  } as any;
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
