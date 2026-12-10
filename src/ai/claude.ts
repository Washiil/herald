import Anthropic from "@anthropic-ai/sdk";
import type { BetaMessageStream } from "@anthropic-ai/sdk/lib/BetaMessageStream";
import type { Effort, ModelChoice } from "../config/index.ts";
import type { UsageCallback } from "./usage.ts";

/** Server-side refusal fallback: a declined request is retried on the model's default fallback. */
const FALLBACK = {
  betas: ["server-side-fallback-2026-07-01"] as Anthropic.Beta.AnthropicBeta[],
  fallbacks: "default" as const,
};

export interface AskOptions {
  system?: string;
  maxTokens?: number;
  effort?: Extract<Effort, "low" | "medium" | "high">;
}

/** The text of a Claude response, with tool calls and other blocks left out. */
export function textOf(message: { content: Anthropic.Beta.BetaContentBlock[] }): string {
  return message.content
    .flatMap((b) => (b.type === "text" ? [b.text] : []))
    .join("")
    .trim();
}

/** Throws if Claude declined `message`, naming the category as a declined decree's outcome does (util/outcome.ts). */
function throwIfDeclined(message: Anthropic.Beta.BetaMessage): void {
  if (message.stop_reason !== "refusal") return;
  throw new Error(`Claude declined (${message.stop_details?.category ?? "policy"})`);
}

/** How every Claude call reports its usage and is stopped. */
export interface CallOptions {
  /** Each round's usage, when it ends. */
  onUsage?: UsageCallback;
  /** Stops the call, and its billing. */
  signal?: AbortSignal;
}

/** What Claude.create takes: a message request, with the model left to the connection. */
export type CreateParams = Omit<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, "model">;
/**
 * How Claude.streamTools reports as it goes, and what it's stopped by. A round stopped part way reports its usage too, as
 * partialUsage guesses it.
 */
export interface StreamOptions extends CallOptions {
  /** Each piece of the reply's text as it's written. */
  onText?: (delta: string) => void;
  /** A model or effort for this call only, over the connection's. */
  choice?: Partial<ModelChoice>;
}

/** Roughly how many characters of text a token is, for guessing what a stopped reply had cost so far. */
const CHARS_PER_TOKEN = 4;

/**
 * What a reply stopped part way has used: the input as the API counted it, and the output as what it wrote suggests (the
 * API only counts output at the end).
 */
function partialUsage(message: Anthropic.Beta.BetaMessage): Anthropic.Beta.BetaUsage {
  return { ...message.usage, output_tokens: Math.max(message.usage.output_tokens, Math.ceil(writtenChars(message) / CHARS_PER_TOKEN)) };
}

/**
 * How much a reply has written so far: its text and its thinking. Thinking that isn't shown (the default on current
 * models) streams empty, so a stopped reply that thought a while is guessed low.
 */
function writtenChars(message: Anthropic.Beta.BetaMessage): number {
  return message.content.reduce((sum, b) => sum + (b.type === "text" ? b.text.length : b.type === "thinking" ? b.thinking.length : 0), 0);
}

/** What Claude.runTools takes: a tool-runner request, with the model left to the connection. */
export type ToolRunParams = Omit<Parameters<Anthropic["beta"]["messages"]["toolRunner"]>[0], "model" | "stream">;

/**
 * What Claude.runTools does after one of Claude's messages: "stop" ends the run there, before the message's tool calls
 * run; a message answers it, as the next user turn; nothing carries on as usual. Only answer a message that calls no
 * tools (one that ended Claude's turn), since the API wants a tool call's result right after it.
 */
export type AfterMessage = (message: Anthropic.Beta.BetaMessage) => "stop" | Anthropic.Beta.BetaMessageParam | undefined;

/** How Claude.runTools reports and is stopped, and what it does after each message. */
export interface RunToolsOptions extends CallOptions {
  after?: AfterMessage;
}

/**
 * Herald's Claude connection: the API client, and the model and effort decrees use. Those start as herald.toml's
 * and can be switched while Herald runs (from the admin panel); each call uses whichever is chosen when it starts.
 */
export class Claude {
  /** herald.toml's model and effort. */
  readonly defaults: ModelChoice;
  private chosen: ModelChoice;

  constructor(
    model: string,
    effort: Effort,
    /** Resolves credentials from ANTHROPIC_API_KEY or an `ant auth login` profile. */
    readonly api: Anthropic = new Anthropic(),
  ) {
    this.defaults = { model, effort };
    this.chosen = this.defaults;
  }

  get model(): string {
    return this.chosen.model;
  }
  get effort(): Effort {
    return this.chosen.effort;
  }
  /** Whether the model or effort differs from herald.toml's. */
  get switched(): boolean {
    return this.model !== this.defaults.model || this.effort !== this.defaults.effort;
  }

  /** Switches the model and effort later calls use; null goes back to herald.toml's. Calls already running keep theirs. */
  choose(choice: ModelChoice | null): void {
    this.chosen = choice ? { model: choice.model, effort: choice.effort } : this.defaults;
  }

  /**
   * A request with the refusal fallback, and the chosen model and effort (or `choice`'s) unless `params` says otherwise.
   */
  private request<P extends object>(params: P, choice: Partial<ModelChoice> = {}) {
    return { ...FALLBACK, model: choice.model ?? this.model, output_config: { effort: choice.effort ?? this.effort }, ...params };
  }

  /** One plain-text Claude call with no tools. Used by generated code for heckles, summaries, etc. */
  async ask(prompt: string, { system, maxTokens, effort }: AskOptions = {}, opts: CallOptions = {}): Promise<string> {
    const response = await this.create(
      {
        max_tokens: maxTokens ?? 4000,
        output_config: { effort: effort ?? "low" },
        ...(system ? { system } : {}),
        messages: [{ role: "user", content: prompt }],
      },
      opts,
    );
    return textOf(response);
  }

  /**
   * One call to this model (at this effort, unless `params` says otherwise), reporting its usage. Throws if
   * Claude declines. `signal` stops it (and its billing) if the caller gives up.
   */
  async create(params: CreateParams, { onUsage, signal }: CallOptions = {}): Promise<Anthropic.Beta.BetaMessage> {
    const response = await this.api.beta.messages.create(this.request(params), { signal });
    onUsage?.(response.model, response.usage);
    throwIfDeclined(response);
    return response;
  }

  /**
   * A call whose reply arrives as it's written, with this connection's model and effort unless `choice` says otherwise.
   * Claude may call `params.tools` (each run as it asks) for up to `params.max_iterations` rounds, every round streaming
   * its text (`onText`, the rounds' text set apart by a blank line) and reporting its usage. Returns the last round's
   * message and every round's text, joined the same way. Throws if Claude declines or a call fails or is stopped; a round
   * stopped part way still reports its usage (see partialUsage), so it isn't recorded as free.
   */
  async streamTools(
    params: ToolRunParams,
    { onText, onUsage, signal, choice = {} }: StreamOptions = {},
  ): Promise<{ final: Anthropic.Beta.BetaMessage; text: string }> {
    const runner = this.api.beta.messages.toolRunner({ ...this.request(params, choice), stream: true }, { signal });
    const texts: string[] = [];
    let final: Anthropic.Beta.BetaMessage | undefined;
    let round: BetaMessageStream | undefined;
    try {
      for await (const stream of runner) {
        round = stream;
        let started = false;
        stream.on("text", (delta) => {
          if (!started && texts.some(Boolean)) onText?.("\n\n");
          started = true;
          onText?.(delta);
        });
        final = await stream.finalMessage();
        round = undefined;
        onUsage?.(final.model, final.usage);
        texts.push(textOf(final));
        throwIfDeclined(final);
      }
    } catch (err) {
      const partial = round?.currentMessage;
      if (partial) onUsage?.(partial.model, partialUsage(partial));
      throw err;
    }
    if (!final) throw new Error("Claude returned nothing.");
    return { final, text: texts.filter(Boolean).join("\n\n") };
  }

  /**
   * Lets Claude call `params.tools` until it's done or out of rounds, reporting every turn's usage (which is
   * why it iterates rather than calling runUntilDone()). `after` sees each message before its tool calls run, and may
   * stop there or answer it (see AfterMessage). Returns the last message, if any.
   */
  async runTools(params: ToolRunParams, { onUsage, signal, after }: RunToolsOptions = {}): Promise<Anthropic.Beta.BetaMessage | undefined> {
    const runner = this.api.beta.messages.toolRunner(this.request(params), { signal });
    let final: Anthropic.Beta.BetaMessage | undefined;
    for await (const message of runner) {
      onUsage?.(message.model, message.usage);
      final = message;
      const next = after?.(message);
      // Leaving the loop here means the message's tool calls never run.
      if (next === "stop") break;
      // While a message is handled, the runner's history leaves it out: pushing anything replaces the history, so the
      // message goes back in ahead of the answer, and the runner sends the next round as long as rounds are left.
      if (next) runner.pushMessages({ role: "assistant", content: message.content }, next);
    }
    return final;
  }
}
