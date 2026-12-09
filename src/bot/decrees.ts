import type { Message, MessageReaction } from "discord.js";
import * as discord from "discord.js";
import { describeContext, recordCode, runAgent } from "../agent/index.ts";
import {
  acting,
  ChannelBlockedError,
  CodeBlockedError,
  CourtierForbiddenError,
  orderRunner,
  type Requester,
  RouteRefusedError,
} from "../court/index.ts";
import type { OrderRow } from "../db/index.ts";
import { collectAttachments } from "../discord/attachments.ts";
import { ORDER_TIMEOUT_MS } from "../orders/index.ts";
import type { HeraldCtx } from "../runtime/ctx.ts";
import { type RunResult, runCode } from "../runtime/sandbox.ts";
import { errorLine, errorMessage } from "../util/errors.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
import { END_ICON, type EndStatus, type Outcome } from "../util/outcome.ts";
import { repliedDecree } from "./follow-up.ts";
import type { Herald } from "./herald.ts";
import { tellPrivately } from "./notify.ts";
import { privateReport } from "./reports.ts";

/** The reaction a decree's message gets while it runs, then for how it ended. */
const REACT: Record<"pending" | EndStatus, string> = { pending: "⏳", ...END_ICON };
/** What Herald's guards throw: an order stopped by one was declined by rule rather than failed. */
const DECLINING_ERRORS = new Set([CourtierForbiddenError, ChannelBlockedError, CodeBlockedError, RouteRefusedError].map((e) => e.name));

/** Told the id of a decree's or order cast's command row as soon as it exists, before any slow work. */
export type OnCommand = (commandId: number) => void;

export interface Work {
  /** Bookkeeping right after the command row is created, before the ⏳ reaction. */
  prepare?(commandId: number): void;
  /** The work itself, run as the requester. Throwing counts as failure with the error's message. */
  run(commandId: number): Promise<Outcome>;
}

/** Where a decree or order cast came from, as its command row records it. */
export interface CommandOrigin {
  channelId: string;
  /** The message that gave it; null for one with no message (cast from the admin panel). */
  messageId: string | null;
  guildId: string | null;
}

/**
 * A decree's or order cast's record, wherever it came from: its command row (and the events saying it started and ended),
 * its work run "as" the requester, so courtier limits apply, and how it ended. `started` runs once the row exists, before
 * the work (a ⏳ reaction, say).
 */
export async function runCommand(
  herald: Herald,
  origin: CommandOrigin,
  command: string,
  requester: Requester,
  work: Work,
  hooks: { onCommand?: OnCommand; started?: () => Promise<void> } = {},
): Promise<{ commandId: number; result: Outcome; ms: number }> {
  const { store } = herald;
  const started = performance.now();
  const row = { ...origin, text: command, userId: requester.id };
  const commandId = store.insertCommand(row);
  hooks.onCommand?.(commandId);
  bus.emit("command.start", { id: commandId, ...row });
  work.prepare?.(commandId);
  await hooks.started?.();
  const result = await workScope.run(`cmd ${commandId}`, () =>
    acting.run(requester, async (): Promise<Outcome> => {
      try {
        return await work.run(commandId);
      } catch (err) {
        return { status: "error", text: errorMessage(err) };
      }
    }),
  );
  const ms = performance.now() - started;
  store.finishCommand(commandId, result.status, result.text);
  bus.emit("command.end", { id: commandId, status: result.status, outcome: result.text, ms });
  return { commandId, result, ms };
}

/**
 * The life of a decree or order given in a message. In a server the channel only ever sees reactions (⏳, then ✅, ❌ or
 * 🚫), and why it failed or was declined goes to the requester by DM; in a DM, that's replied right there. Anything the
 * work is meant to say is posted by the generated code itself.
 */
async function carryOut(
  herald: Herald,
  message: Message,
  command: string,
  requester: Requester,
  work: Work,
  onCommand?: OnCommand,
): Promise<void> {
  const origin = { channelId: message.channelId, messageId: message.id, guildId: herald.guildFor(message)?.id ?? null };
  const shown: { pending?: MessageReaction | null } = {};
  const { commandId, result } = await runCommand(herald, origin, command, requester, work, {
    onCommand,
    started: async () => {
      shown.pending = await message.react(REACT.pending).catch(() => null);
    },
  });
  await shown.pending?.users.remove(herald.client.user!.id).catch(() => {});
  await message.react(REACT[result.status]).catch(() => {});
  if (result.status === "ok") return;
  await tellPrivately(message, requester, privateReport(commandId, message, command, result.status, result.text));
}

/** Runs a decree through Claude. */
export function handleDecree(
  herald: Herald,
  message: Message,
  command: string,
  requester: Requester,
  onCommand?: OnCommand,
): Promise<void> {
  const work: Work = {
    run: async (commandId) => {
      const ctx = await herald.ctxForMessage(message, requester, commandId);
      const attachments = await collectAttachments(message);
      const repliedTo = await repliedDecree(message, herald.store);
      let context = describeContext({
        message,
        guild: ctx.guild,
        store: herald.store,
        isBlocked: (id) => herald.isBlockedChannel(id),
        activeTasks: herald.tasks.list(ctx.guild?.id),
        requester,
        monarch: { id: herald.monarchId, name: ctx.monarch ? `${ctx.monarch.displayName} (@${ctx.monarch.user.username})` : "the monarch" },
        repliedTo,
      });
      if (attachments.lines.length) context += `\nAttachments:\n${attachments.lines.join("\n")}`;
      return runAgent(
        herald.agent,
        command,
        context,
        { ctx, requester, store: herald.store, tasks: herald.tasks, commandId },
        attachments.blocks,
      );
    },
  };
  return carryOut(herald, message, command, requester, work, onCommand);
}

/**
 * Casting a saved order, as work: its code recorded and its use counted, then run directly, with no Claude call to plan
 * it (ctx.ai calls inside it still cost), with the ctx `ctxFor` builds and within ORDER_TIMEOUT_MS. A cast one of Herald's
 * guards stopped (courtier limits, a blocked channel, blocked code or a refused route) is declined. `ran` gets the run.
 */
export function orderWork(
  herald: Herald,
  order: OrderRow,
  ctxFor: (commandId: number) => Promise<HeraldCtx>,
  ran?: (run: RunResult) => void,
): Work {
  return {
    prepare: (commandId) => {
      recordCode(herald.store, commandId, { tool: "order", description: order.name, code: order.code });
      herald.store.markOrderUsed(order.name);
    },
    run: async (commandId) => {
      const run = await runCode(order.code, { ctx: await ctxFor(commandId), discord }, { timeoutMs: ORDER_TIMEOUT_MS });
      ran?.(run);
      if (run.ok) return { status: "ok", text: `Order "${order.name}" cast.` };
      const error = run.error!;
      if (DECLINING_ERRORS.has(error.name)) return { status: "declined", text: `Order "${order.name}" declined: ${error.message}` };
      return { status: "error", text: `Order "${order.name}" failed: ${errorLine(error)}` };
    },
  };
}

/**
 * Casts a saved order given in a message. It runs as the caster, held to courtier limits if either the caster or whoever
 * saved the order is a courtier.
 */
export function castOrder(
  herald: Herald,
  message: Message,
  command: string,
  order: OrderRow,
  args: string,
  caster: Requester,
  onCommand?: OnCommand,
): Promise<void> {
  const requester = orderRunner(caster, order.owner_id);
  const work = orderWork(herald, order, (commandId) => herald.ctxForMessage(message, requester, commandId, args));
  return carryOut(herald, message, command, requester, work, onCommand);
}
