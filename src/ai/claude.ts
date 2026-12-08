import Anthropic from "@anthropic-ai/sdk";
import type { Effort } from "../config/index.ts";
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
/** What Claude.runTools takes: a tool-runner request, with the model left to the connection. */
export type ToolRunParams = Omit<Parameters<Anthropic["beta"]["messages"]["toolRunner"]>[0], "model" | "stream">;

/** Herald's Claude connection: the API client, and the model and effort decrees use. */
export class Claude {
  constructor(
    readonly model: string,
    readonly effort: Effort,
    /** Resolves credentials from ANTHROPIC_API_KEY or an `ant auth login` profile. */
    readonly api: Anthropic = new Anthropic(),
  ) {}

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
