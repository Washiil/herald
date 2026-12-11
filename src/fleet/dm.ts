import { ActionRowBuilder, Events, type Message, StringSelectMenuBuilder, type StringSelectMenuInteraction } from "discord.js";
import type { Packet } from "./adapter.ts";
import type { Fleet } from "./host.ts";

export function routeDMs(fleet: Fleet) {
  const packets = new Map<string, Packet>();
  const pending = new Map<string, { user: string; packet: Packet; guilds: Awaited<ReturnType<Fleet["list"]>> }>();
  const client = fleet.client;
  client.on(Events.Raw, (p) => {
    if (p.t === "MESSAGE_CREATE" && !p.d.guild_id && !p.d.author.bot) {
      const d = structuredClone(p.d);
      d.channel_type = 1;
      delete d.referenced_message;
      delete d.message_reference;
      delete d.message_snapshots;
      packets.set(d.id, { t: p.t, d });
      setTimeout(() => packets.delete(d.id), 30000).unref();
    }
  });
  const menu = (key: string, page: number) => {
    const list = pending.get(key)!.guilds;
    const options = list.slice(page * 23, page * 23 + 23).map((g) => ({ label: g.name.slice(0, 100), value: g.id }));
    if (page > 0) options.push({ label: "Previous page", value: `page${page - 1}` });
    if ((page + 1) * 23 < list.length) options.push({ label: "Next page", value: `page${page + 1}` });
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
      new StringSelectMenuBuilder().setCustomId(key).addOptions(options),
    );
  };
  async function dispatch(p: Packet, id: string) {
    const i = fleet.instances.get(id);
    if (!i || !(await i.permits(p.d.author.id))) return false;
    i.broker.allowDm(p.d.channel_id, p.d.author.id, p.d.id);
    i.event(p);
    return true;
  }
  async function command(m: Message) {
    const p = packets.get(m.id);
    if (!p) return;
    packets.delete(m.id);
    const match = /^(\d{17,20})\s+([\s\S]*)$/.exec(m.content.trim());
    if (match) {
      p.d.content = match[2];
      if (!(await dispatch(p, match[1]))) await m.reply("That server is unavailable.");
      return;
    }
    const guilds = (await fleet.list(m.author.id)).filter((g) => g.status === "running");
    if (!guilds.length) return;
    const key = `guild:${m.id}`;
    pending.set(key, { user: m.author.id, packet: p, guilds });
    setTimeout(() => pending.delete(key), 300000).unref();
    await m.reply({ content: "Which server should I use?", components: [menu(key, 0)] });
  }
  async function choose(click: StringSelectMenuInteraction) {
    const key = click.customId;
    const entry = pending.get(key);
    if (!entry || entry.user !== click.user.id) return click.reply("Selection expired.");
    const id = click.values[0];
    if (id.startsWith("page")) return click.update({ components: [menu(key, Number(id.slice(4)))] });
    pending.delete(key);
    await click.deferUpdate();
    const g = entry.guilds.find((g) => g.id === id);
    const ok = g && (await dispatch(entry.packet, id));
    await click.editReply({ content: ok ? `Sent to ${g.name}` : "Server unavailable.", components: [] });
  }
  client.on(Events.MessageCreate, (m) => {
    if (!m.inGuild()) void command(m).catch(console.error);
  });
  client.on(Events.InteractionCreate, (i) => {
    if (!i.inGuild() && i.isStringSelectMenu() && i.customId.startsWith("guild:")) void choose(i).catch(console.error);
  });
}
