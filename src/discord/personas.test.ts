import { expect, test } from "bun:test";
import { ChannelType, Collection } from "discord.js";
import { Personas } from "./personas.ts";

const BOT = "999";

/** A webhook as the API lists or makes it. */
const apiHook = (id: string, channelId: string, fields: { name?: string; owner?: string; token?: string | null } = {}) => ({
  id,
  type: 1,
  channel_id: channelId,
  name: fields.name ?? "Herald",
  user: { id: fields.owner ?? BOT },
  token: fields.token === undefined ? `tok${id}` : fields.token,
});
type ApiHook = ReturnType<typeof apiHook>;

/** A Discord error with its code, as discord.js throws them. */
const discordError = (code: number) => Object.assign(new Error(`Discord error ${code}`), { code });

/**
 * A fake client over a fake Discord: its channels by id (text ones unless a type is given), each channel's webhooks as
 * the API lists them, every request made, and what each webhook post sent.
 */
function fakeDiscord(channels: Record<string, { type?: ChannelType; parentId?: string }> = {}, hooks: Record<string, ApiHook[]> = {}) {
  const requests: string[] = [];
  const posts: { hook: string; body: Record<string, unknown>; threadId: string | null }[] = [];
  /** Channels where listing webhooks fails with this Discord error code, and webhooks deleted since they were listed. */
  const failing = new Map<string, number>();
  const gone = new Set<string>();
  const cache = new Collection(
    Object.entries(channels).map(([id, c]) => [
      id,
      { id, type: c.type ?? ChannelType.GuildText, parentId: c.parentId ?? null, messages: { _add: (d: unknown) => d } },
    ]),
  );
  const rest = {
    get: async (route: string) => {
      requests.push(`GET ${route}`);
      const channelId = route.split("/")[2]!;
      if (failing.has(channelId)) throw discordError(failing.get(channelId)!);
      return hooks[channelId] ?? [];
    },
    post: async (route: string, { body, query }: { body: Record<string, unknown>; query?: URLSearchParams }) => {
      requests.push(`POST ${route}`);
      const [, kind, id] = route.split("/");
      if (kind === "channels") {
        const made = apiHook(`new${requests.length}`, id!);
        hooks[id!] = [...(hooks[id!] ?? []), made];
        return made;
      }
      if (gone.has(id!)) throw discordError(10015);
      posts.push({ hook: id!, body, threadId: query?.get("thread_id") ?? null });
      return { id: `msg${posts.length}`, channel_id: "30", content: body.content };
    },
  };
  const client = {
    user: { id: BOT },
    options: { jsonTransformer: (x: unknown) => x },
    channels: {
      cache,
      fetch: async (id: string) => {
        requests.push(`fetch ${id}`);
        return cache.get(id) ?? null;
      },
    },
    rest,
  };
  return { client: client as never, requests, posts, hooks, failing, gone };
}

/** A channel as generated code may hand one in: only its id should be taken. */
const handed = (id: string, extra: object = {}) => ({ id, ...extra }) as never;

test("a persona posts through the channel's webhook of Herald's, reusing one it finds and remembering it", async () => {
  const others = [apiHook("1", "30", { owner: "someone" }), apiHook("2", "30", { token: null }), apiHook("3", "30", { name: "Viv" })];
  const discord = fakeDiscord({ "30": {} }, { "30": [...others, apiHook("4", "30")] });
  const personas = new Personas(discord.client);
  expect(personas.owns("4")).toBe(false);

  const viv = personas.as({ name: "Viv", avatar: "https://cdn.example/viv.png" });
  await viv.send(handed("30"), "woof");
  await viv.send(handed("30"), { content: "look", embeds: [{ title: "a ball" }] });
  expect(discord.posts.map((p) => [p.hook, p.threadId])).toEqual([
    ["4", null],
    ["4", null],
  ]);
  expect(discord.posts[0]!.body).toMatchObject({ content: "woof", username: "Viv", avatar_url: "https://cdn.example/viv.png" });
  expect(discord.posts[1]!.body).toMatchObject({ content: "look", embeds: [{ title: "a ball" }], username: "Viv" });
  expect(discord.requests.filter((r) => r.startsWith("GET"))).toEqual(["GET /channels/30/webhooks"]); // looked up once
  expect([personas.owns("4"), personas.channelOf("4"), personas.owns("1")]).toEqual([true, "30", false]);
});

test("a channel with no webhook of Herald's gets one, made once even for posts at the same moment, as Herald", async () => {
  const discord = fakeDiscord({ "30": {} }, { "30": [apiHook("1", "30", { owner: "someone" })] });
  let trusted = 0;
  const personas = new Personas(discord.client, async (fn) => {
    trusted++;
    return fn();
  });
  await Promise.all([personas.send(handed("30"), { name: "Viv" }, "a"), personas.send(handed("30"), { name: "Rex" }, "b")]);
  expect(discord.requests.filter((r) => !r.startsWith("POST /webhooks"))).toEqual([
    "GET /channels/30/webhooks",
    "POST /channels/30/webhooks",
  ]);
  expect(trusted).toBe(1);
  const made = discord.posts[0]!.hook;
  expect(discord.posts.map((p) => [p.hook, p.body.username])).toEqual([
    [made, "Viv"],
    [made, "Rex"],
  ]);
  expect(personas.channelOf(made)).toBe("30"); // as Discord said, not as anything handed in
});

test("only a channel's id is taken from what code hands in: Herald looks the channel up itself", async () => {
  const discord = fakeDiscord({ "30": {}, "31": { type: ChannelType.PublicThread, parentId: "30" } });
  const personas = new Personas(discord.client);
  const touched: string[] = [];
  const lying = {
    id: "30",
    isThread: () => touched.push("isThread") > 0, // claims to be a thread of another channel
    parentId: "77",
    fetchWebhooks: async () => touched.push("fetchWebhooks"),
    createWebhook: async () => touched.push("createWebhook"),
    get client() {
      touched.push("client");
      return {};
    },
  } as never;
  await personas.send(lying, { name: "Viv" }, "in the channel");
  await personas.send(handed("31"), { name: "Viv" }, "in the thread");
  expect(touched).toEqual([]);
  expect(discord.posts.map((p) => [p.body.content, p.threadId])).toEqual([
    ["in the channel", null], // Herald's own channel 30, not the thread it claimed to be
    ["in the thread", "31"], // a thread posts through its channel's webhook
  ]);
  expect(discord.requests.filter((r) => r.startsWith("GET"))).toEqual(["GET /channels/30/webhooks"]);
});

test("with no webhook to post through, a persona's post is a message headed with its name", async () => {
  const discord = fakeDiscord({ "100000000000000001": { type: ChannelType.DM }, "40": {} });
  discord.failing.set("40", 50013); // Herald lacks Manage Webhooks there
  const personas = new Personas(discord.client, () => {
    throw new Error("a DM or an id that isn't bare never needs a webhook");
  });
  const sent: unknown[] = [];
  const channel = (id: string) => handed(id, { isSendable: () => true, send: async (o: unknown) => sent.push(o) });
  await personas.send(channel("<#30>"), { name: "Viv" }, "hi"); // not a bare id: never looked up
  await personas.send(channel("100000000000000001"), { name: "Viv" }, { embeds: [{ title: "x" }] }); // a DM
  expect(sent).toEqual([{ content: "**Viv**: hi" }, { embeds: [{ title: "x" }], content: "**Viv**:" }]);
  expect(discord.requests).toEqual([]);

  const allowed = new Personas(discord.client);
  await allowed.send(channel("40"), { name: "Viv" }, "no permission");
  expect(sent.at(-1)).toEqual({ content: "**Viv**: no permission" });
  expect(discord.posts).toEqual([]);
});

test("a webhook found gone is made again once; a failed lookup is tried again next time", async () => {
  const discord = fakeDiscord({ "30": {}, "40": {} }, { "30": [apiHook("4", "30")] });
  const personas = new Personas(discord.client);
  await personas.send(handed("30"), { name: "Viv" }, "first");
  // Someone deletes it in the channel's settings: Discord no longer knows it, or lists it.
  discord.gone.add("4");
  discord.hooks["30"] = [];
  await personas.send(handed("30"), { name: "Viv" }, "again");
  expect(discord.posts.map((p) => p.body.content)).toEqual(["first", "again"]);
  expect(personas.owns("4")).toBe(false);
  expect(personas.channelOf(discord.posts[1]!.hook)).toBe("30");

  discord.failing.set("40", 500);
  await expect(personas.send(handed("40"), { name: "Viv" }, "hi")).rejects.toThrow("Discord error 500");
  discord.failing.delete("40");
  await personas.send(handed("40"), { name: "Viv" }, "hi");
  expect(discord.posts.at(-1)!.body.content).toBe("hi");
});

test("the webhook is found or made with Herald's own REST handle, taken as Herald starts, never one code has put on the client since", async () => {
  const discord = fakeDiscord({ "30": {} }, { "30": [] });
  const personas = new Personas(discord.client, async (fn) => fn());
  const planted: string[] = [];
  (discord.client as { rest: unknown }).rest = {
    get: async (route: string) => planted.push(`GET ${route}`),
    post: async (route: string) => planted.push(`POST ${route}`),
  };
  await personas.send(handed("30"), { name: "Viv" }, "hello").catch(() => {}); // (the post itself goes as the caller's)
  // The lookup, made as Herald outside whoever is acting, never touched the planted one.
  expect(planted.filter((r) => r.includes("/channels/30/webhooks"))).toEqual([]);
  expect(discord.requests).toEqual(["GET /channels/30/webhooks", "POST /channels/30/webhooks"]);
});
