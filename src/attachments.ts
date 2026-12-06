import type Anthropic from "@anthropic-ai/sdk";
import type { Attachment, Message } from "discord.js";
import { errorMessage } from "./util/errors.ts";

type Block = Anthropic.Beta.BetaContentBlockParam;
type ImageType = "image/jpeg" | "image/png" | "image/gif" | "image/webp";

const IMAGE_TYPES = new Set<string>(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const TEXT_TYPE = /^(text\/|application\/(json|xml|javascript|x-yaml))/;
const TEXT_EXT = /\.(txt|md|json|csv|tsv|log|ya?ml|xml|html|css|js|ts|py)$/i;

const LIMITS = {
  images: 5,
  imageBytes: 5 * 1024 * 1024,
  pdfs: 2,
  pdfBytes: 10 * 1024 * 1024,
  textBytes: 100 * 1024,
};

export interface CollectedAttachments {
  /** Content blocks for Claude: images, PDFs and small text files it can read directly. */
  blocks: Block[];
  /** One line per attachment for the context block, with the URL generated code can use. */
  lines: string[];
}

/** Gathers attachments on the command and on the message it replies to. */
export async function collectAttachments(message: Message): Promise<CollectedAttachments> {
  const sources: { attachment: Attachment; from: string }[] = message.attachments.map((a) => ({ attachment: a, from: "the command" }));
  if (message.reference?.messageId) {
    const replied = await message.fetchReference().catch(() => null);
    replied?.attachments.forEach((a) => sources.push({ attachment: a, from: `the replied-to message by ${replied.author.username}` }));
  }

  const blocks: Block[] = [];
  const lines: string[] = [];
  const count = { images: 0, pdfs: 0 };
  for (const { attachment: a, from } of sources) {
    const type = (a.contentType ?? "").split(";")[0]!.trim();
    let shown = "listed only";
    try {
      if (IMAGE_TYPES.has(type) && a.size <= LIMITS.imageBytes && count.images < LIMITS.images) {
        blocks.push({ type: "image", source: { type: "base64", media_type: type as ImageType, data: await download(a.url) } });
        count.images++;
        shown = "image shown to you";
      } else if (type === "application/pdf" && a.size <= LIMITS.pdfBytes && count.pdfs < LIMITS.pdfs) {
        blocks.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: await download(a.url) }, title: a.name });
        count.pdfs++;
        shown = "PDF shown to you";
      } else if ((TEXT_TYPE.test(type) || TEXT_EXT.test(a.name)) && a.size <= LIMITS.textBytes) {
        const text = Buffer.from(await download(a.url), "base64").toString("utf8");
        blocks.push({ type: "text", text: `<attachment name="${a.name}">\n${text}\n</attachment>` });
        shown = "text shown to you";
      }
    } catch (err) {
      shown = `couldn't load: ${errorMessage(err)}`;
    }
    lines.push(`- ${a.name} (${type || "unknown type"}, ${Math.ceil(a.size / 1024)} KB, from ${from}; ${shown}) url: ${a.url}`);
  }
  return { blocks, lines };
}

async function download(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer()).toString("base64");
}
