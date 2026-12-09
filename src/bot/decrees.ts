import type { Message } from "discord.js";
import * as discord from "discord.js";
import { describeContext, recordCode, runAgent } from "../agent/index.ts";
import { acting, orderRunner, type Requester } from "../court/index.ts";
import type { OrderRow } from "../db/index.ts";
import { collectAttachments } from "../discord/attachments.ts";
import { ORDER_TIMEOUT_MS } from "../orders/index.ts";
import { runCode } from "../runtime/sandbox.ts";
import { errorLine, errorMessage } from "../util/errors.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
import type { Outcome } from "../util/outcome.ts";
import { repliedDecree } from "./follow-up.ts";
import type { Herald } from "./herald.ts";
import { tellPrivately } from "./notify.ts";
import { failureReport } from "./reports.ts";

const REACT = { pending: "⏳", ok: "✅", failed: "❌" } as const;

/** Told the id of a decree's or order cast's command row as soon as it exists, before any slow work. */
export type OnCommand = (commandId: number) => void;

interface Work {
  /** Bookkeeping right after the command row is created, before the ⏳ reaction. */
  prepare?(commandId: number): void;
  /** The work itself, run as the requester. Throwing counts as failure with the error's message. */
  run(commandId: number): Promise<Outcome>;
}

/**
 * The life of a decree or order. In a server the channel only ever sees reactions (⏳, then ✅ or ❌),
 * and failure details go to the requester by DM; in a DM, failures are replied to right there.
 * Anything the work is meant to say is posted by the generated code itself. The whole run happens
 * "as" the requester, so courtier limits apply.
 */
async function carryOut(
  herald: Herald,
  message: Message,
  command: string,
  requester: Requester,
  work: Work,
  onCommand?: OnCommand,
): Promise<void> {
  const { store } = herald;
  const started = performance.now();
  const row = {
    channelId: message.channelId,
    text: command,
    userId: requester.id,
    messageId: message.id,
    guildId: herald.guildFor(message)?.id ?? null,
  };
  const commandId = store.insertCommand(row);
  onCommand?.(commandId);
  bus.emit("command.start", { id: commandId, ...row });
  work.prepare?.(commandId);
  const pending = await message.react(REACT.pending).catch(() => null);
  const result = await workScope.run(`cmd ${commandId}`, () =>
    acting.run(requester, async (): Promise<Outcome> => {
      try {
        return await work.run(commandId);
      } catch (err) {
        return { ok: false, text: errorMessage(err) };
      }
    }),
  );

  store.finishCommand(commandId, result.ok ? "ok" : "error", result.text);
  bus.emit("command.end", { id: commandId, ok: result.ok, outcome: result.text, ms: performance.now() - started });
  await pending?.users.remove(herald.client.user!.id).catch(() => {});
  await message.react(result.ok ? REACT.ok : REACT.failed).catch(() => {});
  if (result.ok) return;
  await tellPrivately(message, requester, failureReport(commandId, message, command, result.text));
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
 * Casts a saved order: runs its code directly, with no Claude call to plan it (ctx.ai calls inside it
 * still cost). It runs as the caster, held to courtier limits if either the caster or whoever saved
 * the order is a courtier.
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
  const work: Work = {
    prepare: (commandId) => {
      recordCode(herald.store, commandId, {
        tool: "order",
        description: order.name,
        code: order.code,
      });
      herald.store.markOrderUsed(order.name);
    },
    run: async (commandId) => {
      const ctx = await herald.ctxForMessage(message, requester, commandId, args);
      const run = await runCode(order.code, { ctx, discord }, { timeoutMs: ORDER_TIMEOUT_MS });
      if (run.ok) return { ok: true, text: `Order "${order.name}" cast.` };
      return { ok: false, text: `Order "${order.name}" failed: ${errorLine(run.error!)}` };
    },
  };
  return carryOut(herald, message, command, requester, work, onCommand);
}
