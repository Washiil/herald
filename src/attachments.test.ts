import { afterEach, expect, test } from "bun:test";
import { Collection } from "discord.js";
import { collectAttachments } from "./attachments.ts";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function fakeMessage(attachments: object[], replied?: { attachments: object[]; author: string }) {
  const toCollection = (list: object[]) => new Collection(list.map((a, i) => [String(i), a]));
  return {
    attachments: toCollection(attachments),
    reference: replied ? { messageId: "r" } : null,
    fetchReference: async () => ({ attachments: toCollection(replied!.attachments), author: { username: replied!.author } }),
  } as any;
}

test("images, PDFs and text files become content blocks; everything is listed with its URL", async () => {
  globalThis.fetch = (async (url: string) => new Response(url.endsWith(".txt") ? "hello file" : "bytes")) as any;
  const message = fakeMessage(
    [
      { name: "crown.png", contentType: "image/png", size: 2048, url: "https://cdn/crown.png" },
      { name: "notes.txt", contentType: "text/plain; charset=utf-8", size: 10, url: "https://cdn/notes.txt" },
      { name: "song.mp3", contentType: "audio/mpeg", size: 4_000_000, url: "https://cdn/song.mp3" },
    ],
    { attachments: [{ name: "law.pdf", contentType: "application/pdf", size: 5000, url: "https://cdn/law.pdf" }], author: "colden" },
  );
  const { blocks, lines } = await collectAttachments(message);
  expect(blocks.map((b) => b.type)).toEqual(["image", "text", "document"]);
  expect((blocks[1] as any).text).toContain("hello file");
  expect(lines).toHaveLength(4);
  expect(lines[2]).toContain("song.mp3 (audio/mpeg");
  expect(lines[2]).toContain("listed only) url: https://cdn/song.mp3");
  expect(lines[3]).toContain("from the replied-to message by colden; PDF shown to you");
});

test("download failures are reported, not thrown", async () => {
  globalThis.fetch = (async () => new Response("nope", { status: 403 })) as any;
  const { blocks, lines } = await collectAttachments(fakeMessage([{ name: "a.png", contentType: "image/png", size: 1, url: "u" }]));
  expect(blocks).toEqual([]);
  expect(lines[0]).toContain("couldn't load: HTTP 403");
});
