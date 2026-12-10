import type Anthropic from "@anthropic-ai/sdk";
import type { Guild, Message, TextBasedChannel } from "discord.js";
import { describeContext, type IssuingTask, runAgent } from "../agent/index.ts";
import { acting, type Requester } from "../court/index.ts";
import type { CommandRow } from "../db/index.ts";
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
/** Added in a server when the DM saying why a decree failed or was declined couldn't be delivered (DMs closed, say). */
const UNDELIVERED = "📭";

/** Told the id of a decree's command row as soon as it exists, before any slow work. */
export type OnCommand = (commandId: number) => void;

/** Where a decree acts and what Herald records of where it came from. */
export interface DecreeScene {
  guild: Guild | null;
  /**
   * Where it acts, and the channel its command row records ("" if none): a typed decree's message's channel, or the
   * channel a task's decree acts in.
   */
  channel: TextBasedChannel | null;
  /**
   * The message Herald reacts on as it runs and ends, and the decree's ctx.message: a typed decree's own, or the one a
   * task's is about (null if none).
   */
  message: Message | null;
  /** The task that issued it (ctx.decree); null for a decree someone gave in a message. */
  issuer: IssuingTask | null;
}

/** A decree's work, run as its requester: how it ended. */
type Work = (commandId: number) => Promise<Outcome>;

/**
 * The life of a decree: its command row (and the events saying it started and ended), its work run "as" the requester,
 * so courtier limits apply, and how it ended. Throwing counts as failure with the error's message. If it has a message,
 * that only ever gets reactions (⏳, then ✅, ❌ or 🚫). Anything the work is meant to say is posted by the generated code
 * itself. A typed decree's message is recorded as what gave it, so a reply to it follows it up; a task's decree records
 * the task instead.
 */
async function carryOut(
  herald: Herald,
  scene: DecreeScene,
  command: string,
  requester: Requester,
  work: Work,
  onCommand?: OnCommand,
): Promise<{ commandId: number; result: Outcome }> {
  const { store } = herald;
  const { message, issuer } = scene;
  const started = performance.now();
  const row = {
    channelId: scene.channel?.id ?? "",
    text: command,
    userId: requester.id,
    messageId: issuer ? null : (message?.id ?? null),
    guildId: scene.guild?.id ?? null,
    taskId: issuer?.id ?? null,
  };
  const commandId = store.insertCommand(row);
  onCommand?.(commandId);
  bus.emit("command.start", { id: commandId, ...row });
  const pending = await message?.react(REACT.pending).catch(() => null);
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
  await pending?.users.remove().catch(() => {}); // Herald's own reaction (the client's user, by default)
  await message?.react(REACT[result.status]).catch(() => {});
  return { commandId, result };
}

/** What only a typed decree brings: the decree it follows up on, and its attachments. */
interface TypedExtras {
  repliedTo: CommandRow | null;
  attachments: { lines: string[]; blocks: Anthropic.Beta.BetaContentBlockParam[] };
}

/** A decree's work through Claude: its ctx, the context it's told, and the agent loop with the requester's tools. */
async function agentWork(
  herald: Herald,
  scene: DecreeScene,
  command: string,
  requester: Requester,
  commandId: number,
  typed?: () => Promise<TypedExtras>,
): Promise<Outcome> {
  const { store, tasks, statuses } = herald;
  const ctx = await herald.buildCtx({
    requester,
    guild: scene.guild,
    channel: scene.channel,
    message: scene.message,
    attribution: { commandId },
  });
  const extras = await typed?.();
  let context = describeContext({
    channel: scene.channel,
    message: scene.message,
    issuer: scene.issuer,
    guild: ctx.guild,
    store,
    isBlocked: (id) => herald.isBlockedChannel(id),
    activeTasks: tasks.list(ctx.guild?.id),
    statusesInUse: ctx.guild ? statuses.inUse(ctx.guild.id) : [],
    requester,
    monarch: { id: herald.monarchId, name: ctx.monarch ? `${ctx.monarch.displayName} (@${ctx.monarch.user.username})` : "the monarch" },
    repliedTo: extras?.repliedTo,
  });
  if (extras?.attachments.lines.length) context += `\nAttachments:\n${extras.attachments.lines.join("\n")}`;
  const guildId = ctx.guild?.id ?? null;
  const deps = { ctx, requester, monarchId: herald.monarchId, store, tasks, commandId, guildId, issuedBy: scene.issuer?.id ?? null };
  return runAgent(herald.agent, command, context, deps, extras?.attachments.blocks);
}

/**
 * Runs a decree given in a message through Claude. In a server, why it failed or was declined goes to the requester by
 * DM (and the decree gets 📭 if that can't be delivered, so they know to look); in a DM, that's replied right there.
 */
export async function handleDecree(
  herald: Herald,
  message: Message,
  command: string,
  requester: Requester,
  onCommand?: OnCommand,
): Promise<void> {
  const scene: DecreeScene = { guild: herald.guildFor(message), channel: message.channel, message, issuer: null };
  const typed = async (): Promise<TypedExtras> => {
    const attachments = await collectAttachments(message);
    return { repliedTo: await repliedDecree(message, herald.store), attachments };
  };
  const work: Work = (commandId) => agentWork(herald, scene, command, requester, commandId, typed);
  const { commandId, result } = await carryOut(herald, scene, command, requester, work, onCommand);
  if (result.status === "ok") return;
  const told = await tellPrivately(message, requester, privateReport(commandId, message, command, result.status, result.text));
  if (!told && message.inGuild()) await message.react(UNDELIVERED).catch(() => {});
}

/**
 * Runs a decree a task issued (ctx.decree) through Claude, as a typed one is run, and says how it ended: no DM to anyone,
 * no inbound log, no attachments or follow-up. Call it as no one (outsideActing): it runs as `requester`.
 */
export function carryOutTaskDecree(
  herald: Herald,
  scene: DecreeScene & { issuer: IssuingTask },
  command: string,
  requester: Requester,
): Promise<{ commandId: number; result: Outcome }> {
  return carryOut(herald, scene, command, requester, (commandId) => agentWork(herald, scene, command, requester, commandId));
}
