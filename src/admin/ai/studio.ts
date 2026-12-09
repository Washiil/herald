/**
 * The Studio's chat: Claude builds one task or order with the monarch, turn by turn. Each turn is asked after the
 * conversation so far and the editor's code as it is now, and its reply streams back as it's written.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { describeApiError, fence, withMonarchPrompt } from "../../agent/index.ts";
import type { Herald } from "../../bot/herald.ts";
import type { StudioKind, StudioMessageInput, StudioMessageRow, StudioSessionRow } from "../../db/index.ts";
import { truncate } from "../../util/text.ts";
import type { AdminEvent, StudioMessage, StudioTurnEvent, StudioTurnRequest } from "../api.ts";
import { validateCode } from "../code.ts";
import { codeDocs, codeScope, readReply } from "./coding.ts";
import { meter } from "./shared.ts";
import { LOOKUP_NOTE, lookupTools } from "./studio-tools.ts";

/** Room for a long reply: a summary and a whole task's code. */
const MAX_TOKENS = 32000;
/** How many requests a turn may make, looking things up between them. */
const LOOKUP_ROUNDS = 6;
/** What a reply says at its end when it stopped early, by why: its length limit, or still looking things up when the rounds ran out. */
const ENDED_EARLY: Partial<Record<string, string>> = {
  max_tokens: "(The reply was cut off at its length limit.)",
  tool_use: "(It looked things up for too long: ask again.)",
};
/**
 * How many earlier messages a turn is asked after at most, and how much of each one's text. Past the most, the oldest go
 * WINDOW_STEP at a time, so the start of the conversation (and with it the cached prefix) stays put for most turns.
 */
const HISTORY_MESSAGES = 30;
const WINDOW_STEP = 10;
const MESSAGE_CHARS = 6000;
/** A cache breakpoint: what comes before it (with it) is cached for the next turn. */
const CACHED = { cache_control: { type: "ephemeral" as const } };
/** A suggested name for the task, as the first line of a first reply. */
const TITLE_LINE = /^[^\S\n]*Title:[^\S\n]*(.+?)[^\S\n]*\n/;
/** How long a first line may get before it's taken not to be a title. */
const TITLE_MAX_CHARS = 200;

type Message = Anthropic.Beta.BetaMessageParam;

/**
 * What the Studio tells Claude about each kind of thing it builds: what its code is, what each turn says about how it's
 * doing (and what that <data> is about), what's particular to building it here, and what its first reply names it with.
 * A new kind is an entry here.
 */
const BUILDS: Record<StudioKind, { what: string; status: string; about: string; here: string; untitled: string }> = {
  task: {
    what: `A task's code is ${codeScope("task")}: its setup, which runs when the task starts and again on every boot.`,
    status:
      "Once the task has been started, the turn also says how it's doing, in a <data> tag of its own: its status, its last error and its latest failed runs; use them to fix what fails.",
    about: "the task as it runs now",
    here: "A task started from the Studio has no channel of its own (ctx.channel is null): to post, find the channel by name or id.",
    untitled: "The task has no name yet: start your reply with one line `Title: <a short name for it>`.",
  },
  order: {
    what: `An order's code is ${codeScope("order")}: it runs each time the order is cast by its name, with ctx.args holding the words after the name.`,
    status: "Once the order has been saved, the turn also says whether it's saved with the current code, in a <data> tag of its own.",
    about: "the order as it's saved",
    here: "Here you don't save the order (save_order isn't one of your tools): the monarch saves it under a name with the Studio's own button, and may cast it once from the Studio to try it. Cast from there, it acts as if cast in a DM to Herald: ctx.channel is a DM, so fall back to a sensible channel of the server for anything channel-specific, and what it replies (ctx.message.reply) is shown in the Studio instead of being posted. Everything else it does, it does for real.",
    untitled:
      "The order has no description yet: start your reply with one line `Title: <what it does and its arguments, in one short line>`.",
  },
};

/**
 * The Studio's instructions for building a `kind`: how its code works, in the decree prompt's own words (as the copilot
 * has them), then the monarch's standing instructions (prompt.md). The same for every turn of a session, so the
 * conversation before each new turn can be cached.
 */
export function studioSystemPrompt(herald: Herald, kind: StudioKind): string {
  const build = BUILDS[kind];
  const base = `You are the Studio in the admin panel of Herald, a Discord bot: the monarch builds one ${kind} with you, turn by turn. ${build.what}

Each turn you get the monarch's request and the ${kind}'s code as it is now (they may have changed it by hand since your last reply). ${build.status} When the code should change, reply with a short markdown summary of what you changed, then the complete new code in one \`\`\`js block, and nothing after it. When they only ask a question, answer it in markdown without a code block.

${build.here}

${LOOKUP_NOTE}

${codeDocs(kind)}`;
  return withMonarchPrompt(base, herald.agent.monarchPrompt ?? "");
}

/** How an earlier message reads to Claude: its words, and (for the latest replies) its code. */
function earlier(m: StudioMessageRow, withCode: boolean): Message {
  const text = truncate(m.text, MESSAGE_CHARS);
  if (m.role === "user") return { role: "user", content: text };
  if (m.status === "stopped" && !text) return { role: "assistant", content: "(The monarch stopped this reply before it wrote anything.)" };
  const ending = m.status === "stopped" ? "\n\n(The monarch stopped this reply before it finished.)" : "";
  const code =
    m.code === null
      ? ""
      : withCode
        ? `\n\n\`\`\`js\n${m.code}\n\`\`\``
        : "\n\n(Its code is left out here: the current code comes with the latest request.)";
  return { role: "assistant", content: `${text || "(No words, only code.)"}${code}${ending}` };
}

/** A message with a cache breakpoint at its end. */
function cachedAfter(message: Message): Message {
  const text = typeof message.content === "string" ? message.content : "";
  return { ...message, content: [{ type: "text", text, ...CACHED }] };
}

/**
 * The messages a turn sends: the latest earlier messages (failed replies left out), the latest reply with code keeping
 * its code (older ones keep their words: the current code comes with every turn), then the request with the editor's
 * code fenced as data. Bounded however long the session gets.
 *
 * Caching: everything before the latest reply with code reads the same next turn (only that reply loses its code then, and
 * this request's own message loses its <data>), so a breakpoint goes on the message just before it. Next turn reads that
 * from the cache and pays in full only for the latest exchange. (With no code yet, nothing changes: the breakpoint goes
 * on the last earlier message.)
 */
export function conversation(
  history: StudioMessageRow[],
  turn: StudioTurnRequest & { kind: StudioKind; untitled: boolean; status?: string | null },
): Message[] {
  const usable = history.filter((m) => m.role === "user" || m.status !== "failed");
  const recent = usable.slice(dropped(usable.length));
  const first = recent.findIndex((m) => m.role === "user"); // a conversation starts with the monarch
  const kept = first < 0 ? [] : recent.slice(first);
  const coded = kept.findLast((m) => m.role === "assistant" && m.code !== null);
  const messages = kept.map((m) => earlier(m, m === coded));
  const mark = coded ? kept.indexOf(coded) - 1 : messages.length - 1;
  if (mark >= 0) messages[mark] = cachedAfter(messages[mark]!);
  const naming = turn.untitled ? `\n\n${BUILDS[turn.kind].untitled}` : "";
  const status = turn.status ? `${fence("data", turn.status, ` about="${BUILDS[turn.kind].about}"`)}\n\n` : "";
  return [
    ...messages,
    { role: "user", content: `${status}${fence("data", turn.code, ' about="the current code"')}\n\n${turn.instruction}${naming}` },
  ];
}

/** How much of each error the task's status shows, and how many of its latest failed runs. */
const STATUS_ERROR_CHARS = 600;
const RECENT_FAILURES = 3;

/**
 * How the task a session started is doing, for Claude's next turn: running, failing, dormant or ended, its runs, whether
 * it runs `draft` or an earlier version, its last error and its latest failed runs (from `events`, the event stream's
 * recent past). Short: it goes with every turn. Null if there's no such task.
 */
export function taskStatus(herald: Herald, events: AdminEvent[], taskId: string, draft: string): string | null {
  const row = herald.store.getTask(taskId);
  if (!row) return null;
  const failures = herald.tasks.list().find((t) => t.id === taskId)?.failures ?? 0;
  const doing =
    row.status !== "active"
      ? `ended (${row.status})`
      : !herald.tasks.has(taskId)
        ? "active but not running (dormant: Herald may be in safe mode)"
        : failures
          ? `running, but its last ${failures} run${failures === 1 ? "" : "s"} failed`
          : "running";
  const failed = events
    .flatMap((e) =>
      e.type === "task.run" && e.data.id === taskId && !e.data.ok ? [`- ${new Date(e.at).toISOString()}: ${e.data.error}`] : [],
    )
    .slice(-RECENT_FAILURES)
    .map((line) => truncate(line, STATUS_ERROR_CHARS));
  return [
    `Task ${row.id} ("${row.description}") is ${doing}.`,
    `It has run ${row.runs} time${row.runs === 1 ? "" : "s"}${row.last_run_at ? `, last at ${new Date(row.last_run_at).toISOString()}` : ""}.`,
    row.code === draft ? "It runs the current code." : "It runs an earlier version: the current code hasn't been deployed yet.",
    ...(row.last_error ? [`Last error: ${truncate(row.last_error, STATUS_ERROR_CHARS)}`] : []),
    ...(failed.length ? ["Latest failed runs:", ...failed] : []),
  ].join("\n");
}

/**
 * Whether the order a session saved is saved with `draft`, for Claude's next turn, and how often it's been cast. Short: it
 * goes with every turn. Null if there's no such order.
 */
export function orderStatus(herald: Herald, name: string, draft: string): string | null {
  const order = herald.store.getOrder(name);
  if (!order) return null;
  const cast = order.uses
    ? `it has been cast ${order.uses} time${order.uses === 1 ? "" : "s"}, last at ${new Date(order.last_used_at!).toISOString()}`
    : "it hasn't been cast yet";
  return [
    `Order "${order.name}" ("${order.description}") is saved; ${cast}.`,
    order.code === draft
      ? "It's saved with the current code."
      : "It's saved with an earlier version: the current code hasn't been saved yet.",
  ].join("\n");
}

/** How many of `count` earlier messages are left out: none up to HISTORY_MESSAGES, then WINDOW_STEP more at a time. */
export function dropped(count: number): number {
  return count <= HISTORY_MESSAGES ? 0 : Math.ceil((count - HISTORY_MESSAGES) / WINDOW_STEP) * WINDOW_STEP;
}

/** A reply's first line, if it names the task (see TITLE_LINE), and the rest. */
export function splitTitle(text: string): { title: string | null; rest: string } {
  const line = TITLE_LINE.exec(text);
  return line ? { title: line[1]!, rest: text.slice(line[0].length).trimStart() } : { title: null, rest: text };
}

/**
 * Takes a reply's suggested name off its first line as it streams (when one was asked for): the first line is held back
 * until it's whole, then comes out as a title or, if it isn't one, as text. Everything after streams straight through.
 */
export class TitleLine {
  private held = "";
  private deciding: boolean;

  constructor(asked: boolean) {
    this.deciding = asked;
  }

  /** The events a new piece of text makes. */
  push(delta: string): StudioTurnEvent[] {
    if (!this.deciding) return text(delta);
    this.held += delta;
    if (!this.held.includes("\n") && this.held.length < TITLE_MAX_CHARS) return [];
    return this.release();
  }

  /** Whatever is still held back, once the reply has ended. */
  end(): StudioTurnEvent[] {
    return this.deciding ? this.release() : [];
  }

  private release(): StudioTurnEvent[] {
    this.deciding = false;
    const { title, rest } = splitTitle(this.held);
    this.held = "";
    return [...(title ? [{ type: "title" as const, title }] : []), ...text(rest)];
  }
}

const text = (piece: string): StudioTurnEvent[] => (piece ? [{ type: "text", text: piece }] : []);

/** A stored message as the panel shows it: a reply's code with Herald's problems with it. */
export function shown(m: StudioMessageRow): StudioMessage {
  const problems = m.role === "assistant" && m.code !== null ? validateCode(m.code) : [];
  return { ...m, problems, lookups: m.lookups ? (JSON.parse(m.lookups) as string[]) : [] };
}

/**
 * One turn of a session's chat (with its task's `status`, once it has one): stores the monarch's message (with the code it
 * was sent with), streams Claude's reply (which may look things up first, see studio-tools.ts, each lookup emitted and kept)
 * through `emit`, then stores the reply with its code and cost and emits it. A reply stopped part way (`signal`, when the
 * monarch presses Stop or leaves) is kept as far as it got, marked stopped and with no code, since its cost was spent and
 * its words were seen; a failed one is kept saying why. Its spend is recorded as source "admin" either way. A turn whose
 * session is deleted meanwhile (which aborts `signal` too) keeps nothing.
 */
export async function studioTurn(
  herald: Herald,
  session: StudioSessionRow,
  turn: StudioTurnRequest & { status?: string | null },
  emit: (event: StudioTurnEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const { store, agent } = herald;
  const history = store.studioMessages(session.id);
  // Until the task or order has a name, each reply suggests one; the panel takes it only if the monarch hasn't typed one meanwhile.
  const untitled = !session.title.trim();
  const sent = store.addStudioMessage({ session_id: session.id, role: "user", text: turn.instruction, code: turn.code, cost_usd: 0 });
  emit({ type: "sent", message: shown(sent) });

  const spend = meter(store);
  const titles = new TitleLine(untitled);
  let seen = "";
  const pass = (events: StudioTurnEvent[]) => {
    for (const event of events) {
      if (event.type === "text") seen += event.text;
      emit(event);
    }
  };
  const choice = { model: session.model ?? undefined, effort: session.effort ?? undefined };
  const lookups: string[] = [];
  const guild = (session.guild_id ? herald.client.guilds.cache.get(session.guild_id) : undefined) ?? herald.homeGuild();
  const tools = lookupTools({ herald, guild }, (label) => {
    lookups.push(label);
    emit({ type: "lookup", label });
  });
  const reply = { session_id: session.id, role: "assistant" as const, model: choice.model ?? agent.claude.model, lookups };
  let stored: StudioMessageInput;
  try {
    const { final, text } = await agent.claude.streamTools(
      {
        max_tokens: MAX_TOKENS,
        max_iterations: LOOKUP_ROUNDS,
        // And each round's own exchange, so the next round of the turn reads it from the cache too.
        cache_control: { type: "ephemeral" },
        tools,
        // The tools and instructions are the same every turn, and most of the conversation is the same next turn (see
        // conversation()): each has a cache breakpoint, so they cost a tenth when read again.
        system: [{ type: "text", text: studioSystemPrompt(herald, session.kind), ...CACHED }],
        messages: conversation(history, { ...turn, kind: session.kind, untitled }),
      },
      { onText: (delta) => pass(titles.push(delta)), onUsage: spend.onUsage, signal, choice },
    );
    pass(titles.end());
    const { summary, code } = readReply(untitled ? splitTitle(text).rest : text);
    const early = final.stop_reason ? ENDED_EARLY[final.stop_reason] : undefined;
    stored = { ...reply, model: final.model, text: early ? `${summary}\n\n${early}` : summary, code, cost_usd: spend.spent().cost };
  } catch (err) {
    const stopped = signal.aborted;
    const text = stopped ? seen.trim() : `Claude couldn't answer: ${describeApiError(err)}`;
    stored = { ...reply, status: stopped ? "stopped" : "failed", text, code: null, cost_usd: spend.spent().cost };
  }
  // The session may have been deleted meanwhile (which stops the turn): then there's nothing to add the reply to.
  if (!store.getStudioSession(session.id)) return;
  emit({ type: "reply", message: shown(store.addStudioMessage(stored)) });
}
