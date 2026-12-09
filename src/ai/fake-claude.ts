/** A Claude connection whose API calls never leave the process, for tests: replies are scripted, request bodies kept. */
import Anthropic from "@anthropic-ai/sdk";
import { Claude } from "./claude.ts";

/** A reply from the fake Claude: content blocks and why it stopped. */
export interface FakeReply {
  content: unknown[];
  stop_reason?: string;
  /** For a streamed reply: how long each few characters of text take to arrive, in ms. */
  pace?: number;
  /** An API error to answer with instead, e.g. { status: 529, type: "overloaded_error" }. */
  error?: { status: number; type: string };
}

/** The fake usage of every reply. */
const FAKE_USAGE = { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
/** How many characters of text each streamed piece carries. */
const PIECE_CHARS = 8;

/**
 * A reply as the API streams it (server-sent events): its text in small pieces, `pace` ms apart, the output count at the
 * end. Hanging up (`signal`) breaks the stream off, as a dropped connection does.
 */
function streamed(message: any, { pace = 0 }: FakeReply, signal?: AbortSignal): Response {
  const events: object[] = [
    { type: "message_start", message: { ...message, content: [], stop_reason: null, usage: { ...FAKE_USAGE, output_tokens: 1 } } },
  ];
  message.content.forEach((block: any, index: number) => {
    if (block.type !== "text") {
      events.push({ type: "content_block_start", index, content_block: block }, { type: "content_block_stop", index });
      return;
    }
    events.push({ type: "content_block_start", index, content_block: { type: "text", text: "" } });
    for (let i = 0; i < block.text.length; i += PIECE_CHARS) {
      events.push({ type: "content_block_delta", index, delta: { type: "text_delta", text: block.text.slice(i, i + PIECE_CHARS) } });
    }
    events.push({ type: "content_block_stop", index });
  });
  events.push(
    {
      type: "message_delta",
      delta: { stop_reason: message.stop_reason, stop_sequence: null },
      usage: { output_tokens: FAKE_USAGE.output_tokens },
    },
    { type: "message_stop" },
  );
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const event = events.shift();
      if (!event) return controller.close();
      if (pace) await Bun.sleep(pace);
      if (signal?.aborted) return controller.error(new DOMException("The operation was aborted.", "AbortError"));
      controller.enqueue(encoder.encode(`event: ${(event as any).type}\ndata: ${JSON.stringify(event)}\n\n`));
    },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream" } });
}

/**
 * A real Claude connection whose API calls never leave the process: each request body is kept, and
 * `reply` answers it (`n` counts from 0), streamed when the request asks. Goes through the real SDK, tool runner included.
 */
export function fakeClaude(reply: (body: any, n: number) => FakeReply): { claude: Claude; bodies: any[] } {
  const bodies: any[] = [];
  const fetch = async (_url: unknown, init: { body: string; signal?: AbortSignal }) => {
    const body = JSON.parse(init.body);
    bodies.push(body);
    const answer = reply(body, bodies.length - 1);
    if (answer.error) {
      const { status, type } = answer.error;
      return Response.json({ type: "error", error: { type, message: type } }, { status });
    }
    const { content, stop_reason = "end_turn" } = answer;
    const message = {
      id: `msg_${bodies.length}`,
      type: "message",
      role: "assistant",
      model: body.model,
      content,
      stop_reason,
      stop_sequence: null,
      usage: FAKE_USAGE,
    };
    if (body.stream) return streamed(message, answer, init.signal);
    return new Response(JSON.stringify(message), { headers: { "content-type": "application/json" } });
  };
  const api = new Anthropic({ apiKey: "test", maxRetries: 0, fetch: fetch as any });
  return { claude: new Claude("claude-opus-5-5", "medium", api), bodies };
}

export const text = (t: string) => ({ type: "text", text: t });
export const toolUse = (id: string, name: string, input: unknown) => ({ type: "tool_use", id, name, input });
