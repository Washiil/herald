import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { type Client, Events, type Guild } from "discord.js";
import type { FleetGuild, FleetServer, GuildSummary, WorkerStatus } from "../admin/api.ts";
import { readMonarchPrompt } from "../agent/index.ts";
import type { Config } from "../config/index.ts";
import { log } from "../util/log.ts";
import type { Packet } from "./adapter.ts";
import { Broker } from "./broker.ts";
import type { ToHost, ToWorker } from "./protocol.ts";
import { guildPath, registry } from "./storage.ts";

export class Instance {
  readonly key = crypto.randomUUID();
  readonly worker = new Worker(new URL("./worker.ts", import.meta.url), { env: process.env.TZ ? { TZ: process.env.TZ } : {} });
  port = 0;
  /** When the worker said it was ready (ms), 0 until then. */
  since = 0;
  last = Date.now();
  readonly abort = new AbortController();
  readonly broker: Broker;
  constructor(
    readonly guild: Guild,
    current: () => boolean,
    private readonly monarch: string,
  ) {
    this.broker = new Broker(guild.client, guild, monarch, current);
  }
  send(m: ToWorker) {
    this.worker.postMessage(m);
  }
  event(packet: Packet) {
    this.broker.observe(packet);
    this.send({ kind: "event", packet });
  }
  headers(id: string) {
    return { authorization: this.key, "x-user": id };
  }
  url(path: string) {
    return `http://127.0.0.1:${this.port}${path}`;
  }
  async permits(id: string) {
    if (!this.port || this.abort.signal.aborted) return false;
    const res = await fetch(this.url("/access"), { headers: this.headers(id), signal: AbortSignal.timeout(4000) });
    return res.ok && (await this.broker.member(id)) && !this.abort.signal.aborted;
  }
  /** The server at a glance, as its worker tells the monarch; null if it doesn't answer in time. */
  async summary(): Promise<GuildSummary | null> {
    if (!this.port || this.abort.signal.aborted) return null;
    return fetch(this.url("/api/summary"), { headers: this.headers(this.monarch), signal: AbortSignal.timeout(4000) })
      .then((res) => (res.ok ? (res.json() as Promise<GuildSummary>) : null))
      .catch(() => null);
  }
  async close() {
    this.abort.abort();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 2500);
      this.worker.onmessage = ({ data }) => {
        if (data.kind === "stopped") {
          clearTimeout(timer);
          resolve();
        }
      };
      this.send({ kind: "stop" });
    });
    this.worker.terminate();
  }
}

export class Fleet {
  readonly instances = new Map<string, Instance>();
  private readonly closing = new Map<string, Promise<void>>();
  private snapshots = new Map<string, Packet>();
  private readonly disconnected = new Set<number>();
  private readonly retries = new Map<string, ReturnType<typeof setTimeout>>();
  /** Each server's latest crash, until its worker has run a minute without one (or the monarch starts it afresh). */
  private crashes = new Map<string, NonNullable<FleetGuild["crash"]>>();
  /** The servers the monarch stopped: none starts until they start it, whatever Discord sends. Kept in the registry. */
  private readonly stopped: Set<string>;
  private ready?: Packet;
  private ai;
  private db;
  private monitor;
  private stopping = false;
  constructor(
    readonly client: Client,
    readonly config: Config,
    api = new Anthropic(),
  ) {
    if (config.dbPath === join(config.dataRoot, "herald.db")) throw Error("Legacy file and registry must have different paths");
    this.db = registry(config.dataRoot);
    if (existsSync(config.dbPath) && !this.db.query("SELECT id FROM guilds WHERE legacy=?").get(config.dbPath))
      throw Error("Legacy database found. Run bun run migrate:guild --guild-id <id> before starting.");
    this.stopped = new Set((this.db.query("SELECT id FROM guilds WHERE stopped=1").all() as { id: string }[]).map((r) => r.id));
    this.ai = Bun.serve({
      development: false,
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      fetch: async (req) => {
        const authorization = req.headers.get("authorization");
        const instance = [...this.instances.values()].find((i) => authorization === `Bearer ${i.key}`);
        if (!instance || req.method !== "POST" || new URL(req.url).pathname !== "/v1/messages") return new Response(null, { status: 403 });
        const headers = new Headers();
        for (const h of ["anthropic-version", "anthropic-beta", "content-type"])
          if (req.headers.has(h)) headers.set(h, req.headers.get(h)!);
        const response = await api
          .post("/v1/messages?beta=true", {
            body: await req.json(),
            headers,
            signal: AbortSignal.any([req.signal, instance.abort.signal]),
            maxRetries: 0,
          })
          .asResponse()
          .catch((e) => Response.json({ error: { message: e.message } }, { status: e.status || 502 }));
        return new Response(response.body, {
          status: response.status,
          headers: { "content-type": response.headers.get("content-type") ?? "application/json" },
        });
      },
    });
    this.monitor = setInterval(() => {
      for (const i of this.instances.values()) {
        if (Date.now() - i.last > 45000) this.crash(i, "Heartbeat timeout");
        else i.send({ kind: "ping" });
      }
    }, 10000);
    client.on(Events.Raw, (p) => this.raw(p));
    client.on(Events.GuildCreate, (g) => this.start(g));
    client.on(Events.GuildAvailable, (g) => this.start(g));
    client.on(Events.ClientReady, () => {
      for (const g of client.guilds.cache.values()) this.start(g);
    });
    client.on(Events.ShardDisconnect, (_, shard) => {
      this.disconnected.add(shard);
      for (const i of this.instances.values()) if (i.guild.shardId === shard) this.drop(i.guild.id);
    });
    const connected = (shard: number) => {
      this.disconnected.delete(shard);
      for (const g of client.guilds.cache.values()) if (g.shardId === shard) this.start(g);
    };
    client.on(Events.ShardResume, connected);
    client.on(Events.ShardReady, connected);
  }
  private raw({ t, d }: Packet) {
    if (t === "READY") {
      this.ready = { t, d: { user: structuredClone(d.user), application: structuredClone(d.application), guilds: [] } };
      return;
    }
    if (t === "GUILD_CREATE") {
      this.snapshots.set(d.id, structuredClone({ t, d }));
      queueMicrotask(() => {
        const g = this.client.guilds.cache.get(d.id);
        if (g) this.start(g);
      });
      return;
    }
    if (t === "GUILD_DELETE") {
      this.snapshots.delete(d.id);
      this.drop(d.id);
      return;
    }
    const channel = d?.channel_id && this.client.channels.cache.get(d.channel_id);
    const id = d?.guild_id ?? (t === "GUILD_UPDATE" ? d.id : channel && !channel.isDMBased() ? channel.guildId : undefined);
    if (id) this.refresh(id, t, d);
    if (id) this.instances.get(id)?.event({ t, d });
  }
  // Keep restart snapshots current even while a worker is recovering.
  private refresh(id: string, t: string, d: Packet["d"]) {
    const s = this.snapshots.get(id)?.d;
    if (!s) return;
    if (t === "GUILD_UPDATE") {
      Object.assign(s, structuredClone(d));
      return;
    }
    const group = /^(CHANNEL|THREAD|GUILD_MEMBER|GUILD_ROLE)_(CREATE|ADD|UPDATE|DELETE|REMOVE)$/.exec(t);
    if (!group) return;
    const field = ({ CHANNEL: "channels", THREAD: "threads", GUILD_MEMBER: "members", GUILD_ROLE: "roles" } as Record<string, string>)[
      group[1]
    ];
    s[field] ??= [];
    const rows: Packet["d"][] = s[field];
    const key = d.role_id ?? d.role?.id ?? d.user?.id ?? d.id;
    const idx = rows.findIndex((row) => (row.user?.id ?? row.id) === key);
    if (group[2] === "DELETE" || group[2] === "REMOVE") {
      if (idx >= 0) rows.splice(idx, 1);
    } else if (idx >= 0) Object.assign(rows[idx], structuredClone(d.role ?? d));
    else if (group[2] !== "UPDATE") rows.push(structuredClone(d.role ?? d));
  }
  private drop(id: string) {
    const old = this.instances.get(id);
    this.instances.delete(id);
    if (old) {
      const closed = old.close().finally(() => this.closing.delete(id));
      this.closing.set(id, closed);
    }
  }
  private crash(i: Instance, reason: string) {
    const id = i.guild.id;
    if (this.instances.get(id) !== i) return;
    log.error(`Guild ${id} stopped: ${reason}`);
    this.instances.delete(id);
    i.abort.abort();
    i.worker.terminate();
    const n = (this.crashes.get(id)?.failures ?? 0) + 1;
    const retry = n <= 5 ? 1000 * 2 ** n : null;
    this.crashes.set(id, { error: reason, at: Date.now(), failures: n, retryAt: retry === null ? null : Date.now() + retry });
    if (retry !== null) {
      const timer = setTimeout(() => {
        this.retries.delete(id);
        const guild = this.client.guilds.cache.get(id);
        if (guild) this.start(guild);
      }, retry).unref();
      this.retries.set(id, timer);
    }
  }
  private clearCrash(id: string) {
    clearTimeout(this.retries.get(id));
    this.retries.delete(id);
    this.crashes.delete(id);
  }
  /** Stops server `g`'s worker (its tasks pause, as at shutdown) and keeps it stopped, across restarts too, until it's started. */
  async stopWorker(g: Guild) {
    this.keepStopped(g.id, true);
    // A crash before it was stopped is no longer news: starting it again starts afresh.
    this.clearCrash(g.id);
    this.drop(g.id);
    await this.closing.get(g.id);
    log.info(`Guild ${g.id} stopped by the monarch.`);
  }
  /** Starts server `g`'s worker afresh, crashes forgotten; one already running is left as it is. */
  async startWorker(g: Guild) {
    this.keepStopped(g.id, false);
    this.clearCrash(g.id);
    await this.closing.get(g.id);
    this.start(g);
  }
  /** Stops server `g`'s worker if it runs, then starts it afresh. */
  async restart(g: Guild) {
    this.drop(g.id);
    await this.startWorker(g);
  }
  private keepStopped(id: string, stopped: boolean) {
    this.db.run("INSERT INTO guilds(id,stopped) VALUES (?,?) ON CONFLICT(id) DO UPDATE SET stopped=excluded.stopped", [
      id,
      Number(stopped),
    ]);
    if (stopped) this.stopped.add(id);
    else this.stopped.delete(id);
  }
  private start(g: Guild) {
    const id = g.id;
    const guild = this.snapshots.get(id);
    const closing = this.closing.get(id);
    if (closing) {
      void closing.then(() => this.start(g));
      return;
    }
    if (
      !guild ||
      !this.ready ||
      !g.available ||
      this.stopping ||
      this.stopped.has(id) ||
      this.disconnected.has(g.shardId) ||
      this.retries.has(id) ||
      this.crashes.get(id)?.retryAt === null ||
      this.instances.has(id) ||
      this.client.guilds.cache.get(id) !== g
    )
      return;
    const current = () => this.instances.get(id) === i;
    const i: Instance = new Instance(g, current, this.config.monarchId);
    this.instances.set(id, i);
    this.db.run("INSERT OR IGNORE INTO guilds(id) VALUES (?)", [id]);
    i.worker.onerror = (e) => this.crash(i, e.message);
    i.worker.onmessage = async ({ data: m }: MessageEvent<ToHost>) => {
      if (!current()) return;
      switch (m.kind) {
        case "ready":
          i.port = m.port;
          i.since = Date.now();
          setTimeout(() => {
            if (!current()) return;
            this.clearCrash(id);
          }, 60000).unref();
          break;
        case "pong":
          i.last = Date.now();
          break;
        case "failed":
          this.crash(i, m.error);
          break;
        case "call":
          try {
            const value = await i.broker.run(m.op);
            if (current()) {
              i.send({ kind: "result", id: m.id, value });
              if (
                m.op.kind === "rest" &&
                m.op.request.method === "POST" &&
                value &&
                typeof value === "object" &&
                "channel_id" in value &&
                "author" in value &&
                i.broker.ownsDm(String(value.channel_id))
              )
                i.event({ t: "MESSAGE_CREATE", d: value });
            }
          } catch (e) {
            if (current()) i.send({ kind: "result", id: m.id, error: String(e), code: (e as { code?: number }).code });
          }
      }
    };
    const { model, effort, monarchId, logLevel, safeMode, blockedByDefault, admin } = this.config;
    const path = guildPath(this.config.dataRoot, id);
    const override = join(dirname(path), "prompt.md");
    i.send({
      kind: "init",
      key: i.key,
      ai: this.ai.url.origin,
      model,
      effort,
      monarchId,
      logLevel,
      safeMode,
      blockedByDefault: blockedByDefault.filter((ch) => g.channels.cache.has(ch)),
      retention: admin.inboxRetentionDays,
      path,
      prompt: readMonarchPrompt(existsSync(override) ? override : this.config.promptPath),
      ready: this.ready,
      guild,
    });
  }
  /** How server `id`'s worker is doing. */
  status(id: string): WorkerStatus {
    if (this.stopped.has(id)) return "stopped";
    const i = this.instances.get(id);
    if (i) return i.port ? "running" : "starting";
    return this.crashes.has(id) ? "crashed" : "unavailable";
  }
  /** Server `g` as the panel's switcher lists it. */
  server(g: Guild): FleetServer {
    return { id: g.id, name: g.name, icon: g.iconURL({ size: 128 }), status: this.status(g.id), members: g.memberCount ?? null };
  }
  /** The servers Herald is in, by name. */
  private guilds(): Guild[] {
    return [...this.client.guilds.cache.values()].sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }
  /** The servers `user` may open: every one for the monarch, whatever its worker is doing; else those whose worker lets them in. */
  async list(user: string): Promise<FleetServer[]> {
    const monarch = user === this.config.monarchId;
    const rows = await Promise.all(
      this.guilds().map(async (g) => {
        const i = this.instances.get(g.id);
        if (!monarch && !(await i?.permits(user).catch(() => false))) return null;
        return this.server(g);
      }),
    );
    return rows.filter((r) => r !== null);
  }
  /** Every server with its worker's health and, from each that runs, a summary: the monarch's Guilds page. */
  overview(): Promise<FleetGuild[]> {
    return Promise.all(
      this.guilds().map(async (g) => {
        const i = this.instances.get(g.id);
        const running = i?.port ? i : undefined;
        return {
          ...this.server(g),
          since: running?.since ?? null,
          crash: this.crashes.get(g.id) ?? null,
          summary: running ? await running.summary() : null,
        };
      }),
    );
  }
  async stop() {
    this.stopping = true;
    clearInterval(this.monitor);
    for (const timer of this.retries.values()) clearTimeout(timer);
    this.retries.clear();
    const all = [...this.instances.values()];
    this.instances.clear();
    await Promise.all([...this.closing.values(), ...all.map((i) => i.close())]);
    await this.ai.stop(true);
    this.db.close();
  }
}
