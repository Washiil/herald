import Anthropic from "@anthropic-ai/sdk";
import type { Effort, ModelChoice } from "../config/index.ts";
import type { UsageCallback } from "./usage.ts";

/** Server-side refusal fallback: a declined request is retried on the model's default fallback. */
export const FALLBACK = {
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

/** What Claude.create takes: a message request, with the model left to the connection. */
export type CreateParams = Omit<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, "model">;
/** What Claude.stream takes: a message request, with the model left to the connection (or to `StreamOptions.choice`). */
export type StreamParams = Omit<Anthropic.Beta.Messages.MessageCreateParamsStreaming, "model" | "stream">;

export interface StreamOptions {
  /** Each piece of the reply's text as it's written. */
  onText?: (delta: string) => void;
  /** The call's usage, when it ends (finished, failed or stopped part way: then as far as the API reported it, see stream()). */
  onUsage?: UsageCallback;
  /** Stops the call, and its billing. */
  signal?: AbortSignal;
  /** A model or effort for this call only, over the connection's. */
  choice?: Partial<ModelChoice>;
}

/** Roughly how many characters of text a token is, for guessing what a stopped reply had cost so far. */
const CHARS_PER_TOKEN = 4;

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

  /** One plain-text Claude call with no tools. Used by generated code for heckles, summaries, etc. */
  async ask(prompt: string, opts: AskOptions = {}, onUsage?: UsageCallback): Promise<string> {
    const response = await this.create(
      {
        max_tokens: opts.maxTokens ?? 4000,
        output_config: { effort: opts.effort ?? "low" },
        ...(opts.system ? { system: opts.system } : {}),
        messages: [{ role: "user", content: prompt }],
      },
      onUsage,
    );
    return textOf(response);
  }

  /**
   * One call to this model (at this effort, unless `params` says otherwise), reporting its usage. Throws if
   * Claude declines. `signal` stops it (and its billing) if the caller gives up.
   */
  async create(params: CreateParams, onUsage?: UsageCallback, signal?: AbortSignal): Promise<Anthropic.Beta.BetaMessage> {
    const response = await this.api.beta.messages.create(
      { ...FALLBACK, model: this.model, output_config: { effort: this.effort }, ...params },
      { signal },
    );
    onUsage?.(response.model, response.usage);
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
    }
    return response;
  }

  /**
   * One call whose reply arrives as it's written (`onText`), with this connection's model and effort unless `choice`
   * says otherwise. Returns the whole reply; throws if Claude declines or the call fails or is stopped. A stopped call
   * still reports its usage: the input as the API counted it, and the output as what was written so far suggests (the API
   * only counts output at the end; see writtenChars), so a stopped reply isn't recorded as free.
   */
  async stream(params: StreamParams, { onText, onUsage, signal, choice = {} }: StreamOptions = {}): Promise<Anthropic.Beta.BetaMessage> {
    const model = choice.model ?? this.model;
    const effort = choice.effort ?? this.effort;
    const stream = this.api.beta.messages.stream({ ...FALLBACK, model, output_config: { effort }, ...params }, { signal });
    if (onText) stream.on("text", (delta) => onText(delta));
    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await stream.finalMessage();
    } catch (err) {
      const partial = stream.currentMessage;
      if (partial) {
        const written = Math.ceil(writtenChars(partial) / CHARS_PER_TOKEN);
        onUsage?.(partial.model, { ...partial.usage, output_tokens: Math.max(partial.usage.output_tokens, written) });
      }
      throw err;
    }
    onUsage?.(response.model, response.usage);
    if (response.stop_reason === "refusal") {
      throw new Error(`Claude declined (${response.stop_details?.category ?? "unknown"})`);
    }
    return response;
  }

  /**
   * Lets Claude call `params.tools` until it's done or out of rounds, reporting every turn's usage (which is
   * why it iterates rather than calling runUntilDone()). Returns the last message, if any.
   */
  async runTools(params: ToolRunParams, onUsage: UsageCallback, signal?: AbortSignal): Promise<Anthropic.Beta.BetaMessage | undefined> {
    const runner = this.api.beta.messages.toolRunner(
      { ...FALLBACK, model: this.model, output_config: { effort: this.effort }, ...params },
      { signal },
    );
    let final: Anthropic.Beta.BetaMessage | undefined;
    for await (const message of runner) {
      onUsage(message.model, message.usage);
      final = message;
    }
    return final;
  }
}
