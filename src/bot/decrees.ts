import type { Message } from "discord.js";
import * as discord from "discord.js";
import { type AgentResult, describeContext, runAgent } from "../agent/index.ts";
import { acting, type Requester } from "../court/index.ts";
import type { OrderRow } from "../db/index.ts";
import { collectAttachments } from "../discord/attachments.ts";
import { ORDER_TIMEOUT_MS } from "../orders/index.ts";
import { runCode } from "../runtime/sandbox.ts";
import { errorLine, errorMessage } from "../util/errors.ts";
import { repliedDecree } from "./follow-up.ts";
import type { Herald } from "./herald.ts";
import { tellPrivately } from "./notify.ts";
import { failureReport } from "./reports.ts";

const REACT = { pending: "⏳", ok: "✅", failed: "❌" } as const;

interface Work {
  /** Bookkeeping right after the command row is created, before the ⏳ reaction. */
  prepare?(commandId: number): void;
  /** The work itself, run as the requester. Throwing counts as failure with the error's message. */
  run(commandId: number): Promise<AgentResult>;
}

/**
 * The life of a decree or order. In a server the channel only ever sees reactions (⏳, then ✅ or ❌),
 * and failure details go to the requester by DM; in a DM, failures are replied to right there.
 * Anything the work is meant to say is posted by the generated code itself. The whole run happens
 * "as" the requester, so courtier limits apply.
 */
async function carryOut(herald: Herald, message: Message, command: string, requester: Requester, work: Work): Promise<void> {
  const { store } = herald;
  const commandId = store.insertCommand({ channelId: message.channelId, text: command, userId: requester.id, messageId: message.id });
  work.prepare?.(commandId);
  const pending = await message.react(REACT.pending).catch(() => null);
  const result = await acting.run(requester, async (): Promise<AgentResult> => {
    try {
      return await work.run(commandId);
    } catch (err) {
      return { ok: false, text: errorMessage(err) };
    }
  });

  store.finishCommand(commandId, result.ok ? "ok" : "error", result.text);
  await pending?.users.remove(herald.client.user!.id).catch(() => {});
  await message.react(result.ok ? REACT.ok : REACT.failed).catch(() => {});
  if (result.ok) return;
  await tellPrivately(message, requester, failureReport(commandId, message, command, result.text));
}

/** Runs a decree through Claude. */
export function handleDecree(herald: Herald, message: Message, command: string, requester: Requester): Promise<void> {
  return carryOut(herald, message, command, requester, {
    run: async (commandId) => {
      const guild = herald.guildFor(message);
      const ctx = await herald.buildCtx({ requester, guild, channel: message.channel, message, attribution: { commandId } });
      const attachments = await collectAttachments(message);
      const repliedTo = await repliedDecree(message, herald.store);
      let context = describeContext({ message, guild, store: herald.store, activeTasks: herald.tasks.list(), requester, repliedTo });
      if (attachments.lines.length) context += `\nAttachments:\n${attachments.lines.join("\n")}`;
      return runAgent(
        herald.agent,
        command,
        context,
        { ctx, requester, store: herald.store, tasks: herald.tasks, commandId },
        attachments.blocks,
      );
    },
  });
}

/**
 * Casts a saved order: runs its code directly, with no Claude call to plan it (ctx.ai calls inside it
 * still cost). It runs as the caster, so a courtier's order is held to courtier limits.
 */
export function castOrder(
  herald: Herald,
  message: Message,
  command: string,
  order: OrderRow,
  args: string,
  requester: Requester,
): Promise<void> {
  return carryOut(herald, message, command, requester, {
    prepare: (commandId) => {
      herald.store.appendCommandCode(commandId, { tool: "order", description: order.name, code: order.code });
      herald.store.markOrderUsed(order.name);
    },
    run: async (commandId) => {
      const guild = herald.guildFor(message);
      const ctx = await herald.buildCtx({ requester, guild, channel: message.channel, message, args, attribution: { commandId } });
      console.log(`[cmd ${commandId}] order ${order.name} (args: ${JSON.stringify(args)})`);
      const run = await runCode(order.code, { ctx, discord }, { timeoutMs: ORDER_TIMEOUT_MS });
      if (run.ok) return { ok: true, text: `Order "${order.name}" cast.` };
      return { ok: false, text: `Order "${order.name}" failed: ${errorLine(run.error!)}` };
    },
  });
}
