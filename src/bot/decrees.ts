import type { Message } from "discord.js";
import { describeContext, runAgent } from "../agent/index.ts";
import { acting, type Requester } from "../court/index.ts";
import { collectAttachments } from "../discord/attachments.ts";
import { errorMessage } from "../util/errors.ts";
import { bus } from "../util/events.ts";
import { workScope } from "../util/log.ts";
import { END_ICON, type EndStatus, type Outcome } from "../util/outcome.ts";
import { repliedDecree } from "./follow-up.ts";
import type { Herald } from "./herald.ts";
import { tellPrivately } from "./notify.ts";
import { privateReport } from "./reports.ts";

/** The reaction a decree's message gets while it runs, then for how it ended. */
const REACT: Record<"pending" | EndStatus, string> = { pending: "⏳", ...END_ICON };

/** Told the id of a decree's command row as soon as it exists, before any slow work. */
export type OnCommand = (commandId: number) => void;

/**
 * The life of a decree given in a message: its command row (and the events saying it started and ended), its work run
 * "as" the requester, so courtier limits apply, and how it ended. Throwing counts as failure with the error's message. In
 * a server the channel only ever sees reactions (⏳, then ✅, ❌ or 🚫), and why it failed or was declined goes to the
 * requester by DM; in a DM, that's replied right there. Anything the work is meant to say is posted by the generated code
 * itself.
 */
async function carryOut(
  herald: Herald,
  message: Message,
  command: string,
  requester: Requester,
  work: (commandId: number) => Promise<Outcome>,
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
  const pending = await message.react(REACT.pending).catch(() => null);
  const result = await workScope.run(`cmd ${commandId}`, () =>
    acting.run(requester, async (): Promise<Outcome> => {
      try {
        return await work(commandId);
      } catch (err) {
        return { status: "error", text: errorMessage(err) };
      }
    }),
  );
  store.finishCommand(commandId, result.status, result.text);
  bus.emit("command.end", { id: commandId, status: result.status, outcome: result.text, ms: performance.now() - started });
  await pending?.users.remove(herald.client.user!.id).catch(() => {});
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
  const work = async (commandId: number): Promise<Outcome> => {
    const ctx = await herald.ctxForMessage(message, requester, commandId);
    const attachments = await collectAttachments(message);
    const repliedTo = await repliedDecree(message, herald.store);
    let context = describeContext({
      channel: message.channel,
      message,
      guild: ctx.guild,
      store: herald.store,
      isBlocked: (id) => herald.isBlockedChannel(id),
      activeTasks: herald.tasks.list(ctx.guild?.id),
      statusesInUse: ctx.guild ? herald.statuses.inUse(ctx.guild.id) : [],
      requester,
      monarch: { id: herald.monarchId, name: ctx.monarch ? `${ctx.monarch.displayName} (@${ctx.monarch.user.username})` : "the monarch" },
      repliedTo,
    });
    if (attachments.lines.length) context += `\nAttachments:\n${attachments.lines.join("\n")}`;
    return runAgent(
      herald.agent,
      command,
      context,
      { ctx, requester, store: herald.store, tasks: herald.tasks, commandId, guildId: ctx.guild?.id ?? null },
      attachments.blocks,
    );
  };
  return carryOut(herald, message, command, requester, work, onCommand);
}
