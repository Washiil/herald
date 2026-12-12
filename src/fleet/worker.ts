import Anthropic from "@anthropic-ai/sdk";
import { Events } from "discord.js";
import { SqlRunner } from "../admin/ai/sql.ts";
import { createAuth } from "../admin/auth.ts";
import { createEventHub } from "../admin/events.ts";
import { buildRoutes } from "../admin/registry.ts";
import { ROUTES } from "../admin/routes/index.ts";
import { sessionRoutes } from "../admin/routes/session.ts";
import { systemPrompt } from "../agent/index.ts";
import { Claude } from "../ai/index.ts";
import { keepInboxPruned, onReady } from "../bot/boot.ts";
import { recordOutboundDm } from "../bot/dm-log.ts";
import { Herald } from "../bot/herald.ts";
import { installHooks } from "../bot/hooks.ts";
import { onMessage } from "../bot/router.ts";
import { listenAsHerald } from "../court/index.ts";
import { acting } from "../court/requester.ts";
import { dismissCourtier } from "../court/roster.ts";
import { Store } from "../db/index.ts";
import { logUncaught, setLogLevel } from "../util/log.ts";
import { localClient, type Operation, type Packet } from "./adapter.ts";
import type { Init, ToHost, ToWorker } from "./protocol.ts";
import { guildDb } from "./storage.ts";

declare const self: { postMessage(m: ToHost): void; onmessage: (e: MessageEvent<ToWorker>) => void };
let next = 0;
const pending = new Map<number, (m: Extract<ToWorker, { kind: "result" }>) => void>();
function call(op: Operation) {
  if (pending.size >= 512) throw Error("Worker busy");
  const id = ++next;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(Error("Discord request timed out"));
    }, 60000);
    pending.set(id, (m) => {
      clearTimeout(timer);
      pending.delete(id);
      if (m.error) reject(Object.assign(Error(m.error), { code: m.code }));
      else resolve(m.value);
    });
    self.postMessage({ kind: "call", id, op });
  });
}
let deliver: (p: Packet) => void;
let stop: () => Promise<void>;
const fail = (e: unknown) => self.postMessage({ kind: "failed", error: String(e) });
self.onmessage = ({ data: m }) => {
  try {
    switch (m.kind) {
      case "init":
        void start(m).catch(fail);
        break;
      case "event":
        deliver(m.packet);
        break;
      case "result":
        pending.get(m.id)?.(m);
        break;
      case "ping":
        self.postMessage({ kind: "pong" });
        break;
      case "stop":
        void stop().then(() => self.postMessage({ kind: "stopped" }), fail);
        break;
    }
  } catch (e) {
    fail(e);
  }
};

async function start(c: Init) {
  setLogLevel(c.logLevel);
  const guildId = c.guild.d.id;
  const local = localClient(c.ready, c.guild, (op) => {
    const actor = acting.getStore();
    if (actor?.role === "courtier" && !store.isCourtier(actor.id)) throw Error("Appointment revoked");
    return call(op);
  });
  const { client } = local;
  const guild = client.guilds.cache.get(guildId)!;
  const store = new Store(guildDb(c.path, guildId, c.blockedByDefault));
  const claude = new Claude(
    c.model,
    c.effort,
    new Anthropic({
      baseURL: c.ai,
      apiKey: null,
      authToken: c.key,
      fetch: async (url, options) => {
        const actor = acting.getStore();
        if (actor?.role !== "courtier") return fetch(url, options);
        const signal = store.appointmentSignal(actor.id);
        return fetch(url, { ...options, signal: options?.signal ? AbortSignal.any([options.signal, signal]) : signal });
      },
    }),
  );
  claude.choose(store.modelChoice());
  const herald = new Herald({
    client,
    store,
    monarchId: c.monarchId,
    guildId,
    agent: { claude, monarchPrompt: c.prompt, systemPrompt: systemPrompt(c.prompt) },
  });
  installHooks(herald);
  listenAsHerald(client, Events.Error, (e: unknown) => logUncaught("Discord", e));
  listenAsHerald(process, "unhandledRejection", (e: unknown) => logUncaught("Unhandled rejection", e));
  const sql = new SqlRunner(c.path);
  const hub = createEventHub();
  const prune = keepInboxPruned(store, c.retention);
  const roleOf = (id: string) => herald.requesterFor(id, id)?.role ?? null;
  const auth = createAuth({
    token: c.key,
    roleOf,
    forwarded(req) {
      if (req.headers.get("authorization") !== c.key) return null;
      const id = req.headers.get("x-user") ?? "";
      const role = roleOf(id);
      return role ? { id, role, name: store.getCourtier(id)?.name ?? "the monarch", avatar: null } : null;
    },
  });
  const routes = ROUTES.filter((r) => !sessionRoutes.some((s) => s.path === r.path));
  const panel = Bun.serve({
    development: false,
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    maxRequestBodySize: 1000000,
    routes: buildRoutes(routes, { herald, auth, sql, hub }),
    fetch(req) {
      return new Response(null, { status: new URL(req.url).pathname === "/access" && auth.sessionUser(req) ? 204 : 403 });
    },
  });
  stop = async () => {
    prune();
    hub.stop();
    herald.statuses.stop();
    herald.tasks.pauseAll();
    await panel.stop(true);
    await sql.stop();
    store.db.close();
  };
  let booting = true;
  const queue: Packet[] = [];
  deliver = (p) => {
    if (p.t === "GUILD_MEMBER_REMOVE") dismissCourtier(herald, p.d.user.id);
    if (p.t === "MESSAGE_CREATE" && !p.d.guild_id && !roleOf(p.d.author.id) && p.d.author.id !== client.user.id) return;
    if (booting && !["GUILD_MEMBERS_CHUNK", "GUILD_MEMBER_REMOVE", "GUILD_MEMBER_ADD", "GUILD_MEMBER_UPDATE"].includes(p.t)) {
      if (queue.length >= 2048) throw Error("Startup event backlog exceeded");
      queue.push(p);
      return;
    }
    local.deliver(p);
  };
  for (const row of store.courtiers()) {
    try {
      const member = await guild.members.fetch({ user: row.user_id, force: true });
      if (member.joinedTimestamp && member.joinedTimestamp > row.added_at) dismissCourtier(herald, row.user_id);
    } catch (e) {
      if ((e as { code?: number }).code === 10007) dismissCourtier(herald, row.user_id);
      else throw e;
    }
  }
  listenAsHerald(client, Events.MessageCreate, (m) => onMessage(herald, m));
  listenAsHerald(client, Events.MessageCreate, (m) => recordOutboundDm(herald, m));
  await onReady(herald, client, { safeMode: c.safeMode });
  booting = false;
  for (const p of queue) local.deliver(p);
  self.postMessage({ kind: "ready", port: panel.port! });
}
