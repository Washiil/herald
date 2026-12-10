import type { AttachmentBuilder, Message, TextBasedChannel } from "discord.js";
import { chunk } from "../util/text.ts";

const PAGE_SIZE = 100;
const DEFAULT_LIMIT = 100;
const DEFAULT_LIMIT_SINCE = 2000;

/**
 * A Discord timestamp that each reader sees relative to now ("3 minutes ago", "in 2 hours"), from a time in ms; or says
 * it can't be read, for a stored time that isn't a date.
 */
export function relTime(ms: number): string {
  if (!Number.isFinite(new Date(ms).getTime())) return "at a time that can't be read";
  return `<t:${Math.floor(ms / 1000)}:R>`;
}

/** Pages back through a channel's history. Returns messages oldest-first. */
export async function fetchMessages(channel: TextBasedChannel, opts: { since?: Date | number; limit?: number } = {}): Promise<Message[]> {
  const since = opts.since === undefined ? 0 : +opts.since;
  const limit = opts.limit ?? (opts.since === undefined ? DEFAULT_LIMIT : DEFAULT_LIMIT_SINCE);
  const out: Message[] = [];
  let before: string | undefined;
  while (out.length < limit) {
    const page = await channel.messages.fetch({ limit: Math.min(PAGE_SIZE, limit - out.length), ...(before ? { before } : {}) });
    if (page.size === 0) break;
    for (const m of page.values()) {
      if (m.createdTimestamp < since) return out.reverse();
      out.push(m);
    }
    before = page.last()!.id;
  }
  return out.reverse();
}

interface ChunkPayload {
  content: string;
  files: AttachmentBuilder[];
}

/**
 * Sends text that may exceed Discord's message limit as consecutive messages, attaching `files`
 * to the last one. `send` gets each payload and its index (so the first can be a reply).
 */
export async function sendInChunks(
  text: string,
  files: AttachmentBuilder[],
  send: (payload: ChunkPayload, index: number) => Promise<unknown> | null,
): Promise<void> {
  const parts = chunk(text);
  for (const [i, part] of parts.entries()) await send({ content: part, files: i === parts.length - 1 ? files : [] }, i);
}
