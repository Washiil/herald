import type { Client, Guild } from "discord.js";
import { routeAsWritten } from "../court/rest-guard.ts";
import type { Operation, Packet, Rest } from "./adapter.ts";

function requireLocal(ok: unknown): asserts ok {
  if (!ok) throw Error("Discord resource outside this guild or unavailable");
}

/** One broker per worker generation. Only host-observed resources confer authority. */
export class Broker {
  private dm = new Map<string, string>();
  private messages = new Map<string, string>();
  private hooks = new Map<string, string>();
  private interactions = new Map<string, { id: string; expires: number }>();
  constructor(
    private client: Client,
    readonly guild: Guild,
    private monarch: string,
    private current: () => boolean,
  ) {}
  observe(p: Packet) {
    if (p.t === "INTERACTION_CREATE" && p.d.guild_id === this.guild.id) {
      for (const [key, item] of this.interactions) if (item.expires <= Date.now()) this.interactions.delete(key);
      this.interactions.set(p.d.token, { id: p.d.id, expires: Date.now() + 900000 });
    }
  }
  ownsDm(channel: string) {
    return this.dm.has(channel);
  }
  allowDm(channel: string, user: string, message?: string) {
    this.dm.set(channel, user);
    if (message) {
      this.messages.set(message, channel);
      if (this.messages.size > 4096) this.messages.delete(this.messages.keys().next().value!);
    }
  }
  async member(id: string) {
    if (id === this.monarch) return true;
    try {
      await this.guild.members.fetch({ user: id, force: true });
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 10007) return false;
      throw e;
    }
  }
  private channel(id: string) {
    const c = this.client.channels.cache.get(id);
    return c && !c.isDMBased() && c.guildId === this.guild.id;
  }
  private references(value: unknown) {
    if (!value || typeof value !== "object") return;
    for (const [key, v] of Object.entries(value)) {
      if (v == null) continue;
      if (key === "guild_id") requireLocal(v === this.guild.id);
      if (
        [
          "channel_id",
          "parent_id",
          "thread_id",
          "webhook_channel_id",
          "afk_channel_id",
          "system_channel_id",
          "rules_channel_id",
          "public_updates_channel_id",
        ].includes(key)
      )
        requireLocal(this.channel(v) || this.dm.has(v));
      if (key === "channel_ids" && Array.isArray(v)) for (const ch of v) requireLocal(this.channel(ch));
      if (key === "role_id") requireLocal(this.guild.roles.cache.has(v));
      if (key === "roles" && Array.isArray(v)) for (const role of v) requireLocal(this.guild.roles.cache.has(role));
      this.references(v);
    }
  }
  private async check(r: Rest) {
    const { fullRoute: path, method, body } = r;
    requireLocal(routeAsWritten(path));
    requireLocal(path.startsWith("/") && !path.includes("//"));
    const [, type, id, part, tail] = path.split("/");
    const q = new URLSearchParams(r.query);
    for (const thread of q.getAll("thread_id")) requireLocal(this.channel(thread));
    this.references(body);
    switch (type) {
      case "guilds":
        requireLocal(id === this.guild.id && !(method === "DELETE" && !part));
        if (part === "members" && tail && /^\d+$/.test(tail) && method !== "GET") requireLocal(await this.member(tail));
        if (part === "roles" && tail) requireLocal(this.guild.roles.cache.has(tail));
        if (part === "roles" && Array.isArray(body)) for (const row of body) requireLocal(this.guild.roles.cache.has(row.id));
        if (part === "channels" && Array.isArray(body)) for (const row of body) requireLocal(this.channel(row.id));
        return;
      case "channels":
        if (this.dm.has(id)) {
          requireLocal(await this.member(this.dm.get(id)!));
          if (
            part === "messages" &&
            tail &&
            this.messages.get(tail) === id &&
            path.startsWith(`/channels/${id}/messages/${tail}/reactions/`) &&
            ["PUT", "DELETE"].includes(method)
          )
            return;
          // A Discord DM channel is shared between guilds. Never expose its history.
          requireLocal(
            (method === "POST" &&
              path === `/channels/${id}/messages` &&
              (!body?.message_reference || this.messages.get(body.message_reference.message_id) === id)) ||
              (method === "POST" && part === "typing"),
          );
        } else requireLocal(this.channel(id));
        requireLocal(part !== "followers");
        return;
      case "users":
        if (path === "/users/@me/channels" && method === "POST") {
          requireLocal(/^\d+$/.test(body?.recipient_id) && (await this.member(body.recipient_id)));
          return;
        }
        requireLocal(method === "GET" && path === `/users/${id}` && /^\d+$/.test(id) && (await this.member(id)));
        return;
      case "interactions":
      case "webhooks": {
        const token = part;
        const interaction = this.interactions.get(token);
        if (interaction && interaction.expires > Date.now()) {
          requireLocal(type === "interactions" ? id === interaction.id : id === this.client.user?.id);
        } else requireLocal(type === "webhooks" && this.hooks.has(id) && this.channel(this.hooks.get(id)!));
        return;
      }
      default:
        requireLocal(false);
    }
  }
  async run(op: Operation) {
    requireLocal(this.current());
    if (op.kind === "members") {
      requireLocal(op.data.guild_id === this.guild.id);
      this.guild.shard.send({ op: 8, d: op.data } as Parameters<Guild["shard"]["send"]>[0]);
      return;
    }
    const r = op.request;
    await this.check(r);
    requireLocal(this.current());
    const { method, fullRoute, body, query, files, reason } = r;
    const channel = fullRoute.split("/")[2];
    if (method === "POST" && this.dm.has(channel) && fullRoute.endsWith("/messages") && body) {
      const label = `[${this.guild.name.replaceAll("@", "＠")}] `;
      if (label.length + (body.content?.length ?? 0) <= 2000) body.content = label + (body.content ?? "");
      else body.embeds = [...(body.embeds ?? []), { description: label }];
    }
    const result: any = await this.client.rest.request({
      method,
      fullRoute,
      body,
      reason,
      auth: !/^\/(interactions|webhooks)\/\d+\/[^/]+/.test(fullRoute),
      query: new URLSearchParams(query),
      files: files?.map((f) => ({ ...f, data: Buffer.from(f.data) })),
    } as Parameters<Client["rest"]["request"]>[0]);
    if (result?.id && method === "POST" && this.dm.has(result.channel_id))
      this.allowDm(result.channel_id, this.dm.get(result.channel_id)!, result.id);
    if (fullRoute === "/users/@me/channels") this.allowDm(result.id, body.recipient_id);
    if (fullRoute.endsWith("/webhooks"))
      for (const hook of Array.isArray(result) ? result : [result]) {
        if (hook?.guild_id === this.guild.id && this.channel(hook.channel_id)) this.hooks.set(hook.id, hook.channel_id);
      }
    return result;
  }
}
