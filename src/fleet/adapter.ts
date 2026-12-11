import { type Client, Events, Status } from "discord.js";
import { createClient } from "../discord/client.ts";

export type Packet = { t: string; d: Record<string, any> };
export type Rest = {
  fullRoute: string;
  method: string;
  query?: string;
  body?: any;
  reason?: string;
  files?: { name: string; data: Uint8Array; contentType?: string }[];
};
export type Operation = { kind: "rest"; request: Rest } | { kind: "members"; data: Packet["d"] };

/** The only code coupled to discord.js's private packet dispatcher and REST queue. One per worker realm. */
export function localClient(ready: Packet, guild: Packet, call: (op: Operation) => Promise<unknown>) {
  const client = createClient();
  const shard = {
    id: 0,
    ping: -1,
    checkReady() {},
    send({ op, d }: { op: number; d: Packet["d"] }) {
      if (op !== 8 || d.guild_id !== guild.d.id) throw Error("Unsupported gateway operation");
      void call({ kind: "members", data: d }).catch((e) => client.emit(Events.Error, e));
    },
  };
  const ws = client.ws as unknown as { status: Status; handlePacket(p: Packet, s: typeof shard): void; shards: Map<number, typeof shard> };
  ws.status = Status.Ready;
  ws.shards.set(0, shard);
  const deliver = (p: Packet) => {
    if (p.d.guild_id && p.d.guild_id !== guild.d.id) throw Error("Misdirected packet");
    client.emit(Events.Raw, p, 0);
    client.ws.emit(p.t, p.d, 0);
    ws.handlePacket(p, shard);
  };
  ws.handlePacket(ready, shard);
  ws.handlePacket(guild, shard);
  Object.assign(client, { readyTimestamp: Date.now() });
  Object.getPrototypeOf(client.rest).queueRequest = async (r: Omit<Rest, "query"> & { query?: URLSearchParams }) => {
    const { fullRoute, method, body, files, reason } = r;
    const result = await call({
      kind: "rest",
      request: {
        fullRoute,
        method,
        files,
        reason,
        query: r.query?.toString(),
        body: body === undefined ? undefined : JSON.parse(JSON.stringify(body)),
      },
    });
    return result instanceof ArrayBuffer ? new Response(result) : Response.json(result ?? null);
  };
  return { client: client as Client<true>, deliver };
}
