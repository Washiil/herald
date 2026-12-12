import type Anthropic from "@anthropic-ai/sdk";
import type { Attachment, Message } from "discord.js";
import { errorMessage } from "../util/errors.ts";
import { attr, fence, inert } from "../util/fence.ts";

type Block = Anthropic.Beta.BetaContentBlockParam;
type ImageType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

const IMAGE_TYPES = new Set<string>(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const TEXT_TYPE = /^(text\/|application\/(json|xml|javascript|x-yaml))/;
const TEXT_EXT = /\.(txt|md|json|csv|tsv|log|ya?ml|xml|html|css|js|ts|py)$/i;
const MB = 1024 * 1024;

/** A kind of attachment Claude can see, how much of it to accept, and how to turn it into a content block. */
interface AttachmentReader {
  /** How the attachment is described in the context once read. */
  shown: string;
  matches(type: string, name: string): boolean;
  maxBytes: number;
  /** At most this many per decree (unlimited if unset). */
  maxCount?: number;
  block(a: Attachment, type: string, bytes: Buffer): Block;
}

/** Tried in order; the first that matches and has room reads the attachment. Others are only listed. */
const READERS: AttachmentReader[] = [
  {
    shown: "image shown to you",
    matches: (type) => IMAGE_TYPES.has(type),
    maxBytes: 5 * MB,
    maxCount: 5,
    block: (_a, type, bytes) => ({
      type: "image",
      source: { type: "base64", media_type: type as ImageType, data: bytes.toString("base64") },
    }),
  },
  {
    shown: "PDF shown to you",
    matches: (type) => type === "application/pdf",
    maxBytes: 10 * MB,
    maxCount: 2,
    block: (a, _type, bytes) => ({
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: bytes.toString("base64") },
      title: a.name,
    }),
  },
  {
    shown: "text shown to you",
    matches: (type, name) => TEXT_TYPE.test(type) || TEXT_EXT.test(name),
    maxBytes: 100 * 1024,
    block: (a, _type, bytes) => {
      const text = bytes.toString("utf8");
      // Fenced as Herald fences anything it quotes: a file can't end its fence early, nor its name the tag.
      return { type: "text", text: fence("attachment", text, attr("name", a.name)) };
    },
  },
];

export interface CollectedAttachments {
  /** Content blocks for Claude: images, PDFs and small text files it can read directly. */
  blocks: Block[];
  /**
   * One line per attachment for the context block, with the URL generated code can use. Each is inert (util/fence.ts), as
   * the context's own values are: it holds names people chose (the file's, the replied-to author's).
   */
  lines: string[];
}

interface Source {
  attachment: Attachment;
  from: string;
}

/** Attachments on the command, then on the message it replies to. */
async function attachmentSources(message: Message): Promise<Source[]> {
  const sources: Source[] = message.attachments.map((a) => ({ attachment: a, from: "the command" }));
  if (!message.reference?.messageId) return sources;
  const replied = await message.fetchReference().catch(() => null);
  if (!replied) return sources;
  for (const a of replied.attachments.values())
    sources.push({ attachment: a, from: `the replied-to message by ${replied.author.username}` });
  return sources;
}

/** Gathers attachments on the command and on the message it replies to. */
export async function collectAttachments(message: Message): Promise<CollectedAttachments> {
  const blocks: Block[] = [];
  const lines: string[] = [];
  const used = new Map<AttachmentReader, number>();
  for (const { attachment: a, from } of await attachmentSources(message)) {
    const type = (a.contentType ?? "").split(";")[0]!.trim();
    const reader = READERS.find(
      (r) => r.matches(type, a.name) && a.size <= r.maxBytes && (r.maxCount === undefined || (used.get(r) ?? 0) < r.maxCount),
    );
    let shown = "listed only";
    if (reader) {
      try {
        blocks.push(reader.block(a, type, await download(a.url, reader.maxBytes)));
        used.set(reader, (used.get(reader) ?? 0) + 1);
        shown = reader.shown;
      } catch (err) {
        shown = `couldn't load: ${errorMessage(err)}`;
      }
    }
    lines.push(inert(`- ${a.name} (${type || "unknown type"}, ${Math.ceil(a.size / 1024)} KB, from ${from}; ${shown}) url: ${a.url}`));
  }
  return { blocks, lines };
}

/** Check the bytes actually received, even when the attachment metadata or HTTP length is stale. */
async function download(url: string, maxBytes: number): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok || !res.body) {
    await res.body?.cancel();
    throw new Error(`HTTP ${res.status}`);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new Error("Attachment exceeds the size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
