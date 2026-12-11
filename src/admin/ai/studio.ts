/**
 * The Studio's chat: Claude builds one task with the monarch or a courtier, turn by turn. Each turn is asked after the
 * conversation so far and the editor's code as it is now, and its reply streams back as it's written.
 */
import type Anthropic from "@anthropic-ai/sdk";
import { describeApiError, TASK_DOCS, withMonarchPrompt } from "../../agent/index.ts";
import type { Herald } from "../../bot/herald.ts";
import { grantedTo, isCourtier, type Requester } from "../../court/index.ts";
import type { StudioKind, StudioMessageInput, StudioMessageRow, StudioSessionRow } from "../../db/index.ts";
import { fence } from "../../util/fence.ts";
import { truncate } from "../../util/text.ts";
import type { AdminEvent, StudioMessage, StudioTurnEvent, StudioTurnRequest } from "../api.ts";
import { validateCode } from "../code.ts";
import { sessionOwner } from "../court.ts";
import { codeDocs, courtierNote, readReply, TASK_SCOPE } from "./coding.ts";
import { failedRuns, failuresOf, meter, quotedName } from "./shared.ts";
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

/** What the Studio knows of each kind of thing it builds. */
interface Build {
  /** What its code is. */
  what: string;
  /** The decree prompt's docs for its code. */
  docs: string;
  /** How it's doing, for a turn (null for nothing to say): `draft` is the code the turn is sent with, `events` the event stream's recent past. */
  status(herald: Herald, session: StudioSessionRow, draft: string, events: AdminEvent[]): string | null;
  /** What the instructions say each turn tells of how it's doing. */
  statusNote: string;
  /** What that status's <data> is about. */
  about: string;
  /** What's particular to building it here. */
  here: string;
  /** What asks the first reply to name it. */
  untitled: string;
}

/** Each kind of thing the Studio builds. A new kind is an entry here. */
const BUILDS: Record<StudioKind, Build> = {
  task: {
    what: `A task's code is ${TASK_SCOPE}: its setup, which runs when the task starts and again on every boot.`,
    docs: TASK_DOCS,
    status: (herald, session, draft, events) => (session.task_id ? taskStatus(herald, events, session.task_id, draft) : null),
    statusNote:
      "Once the task has been started, the turn also says how it's doing, in a <data> tag of its own: its status, its last error and its latest failed runs; use them to fix what fails.",
    about: "the task as it runs now",
    here: "A task started from the Studio has no channel of its own (ctx.channel is null): to post, find the channel by name or id.",
    untitled: "The task has no name yet: start your reply with one line `Title: <a short name for it>`.",
  },
};

/** Who builds in a session, as the Studio's instructions and its chat name them: the monarch, or the courtier whose session it is. */
function builder(owner: Requester): { who: string; whose: string; stopped: string } {
  if (!isCourtier(owner)) return { who: "the monarch", whose: "the monarch's", stopped: "The monarch" };
  const name = quotedName(owner.name);
  return { who: `${name}, a courtier,`, whose: "their", stopped: name };
}

/**
 * The Studio's instructions for building a `kind` for its owner (see sessionOwner): how its code works, in the decree prompt's
 * own words (as the copilot has them), then the monarch's standing instructions (prompt.md). A courtier is named, and given
 * the limits their task runs under with the powers granted them now. The same for every turn of a session, so the
 * conversation before each new turn can be cached (but for the turn after a grant or revoke, read afresh).
 */
function studioSystemPrompt(herald: Herald, kind: StudioKind, owner: Requester): string {
  const build = BUILDS[kind];
  const { who, whose } = builder(owner);
  const limits = isCourtier(owner) ? `\n\n${courtierNote(owner.name, grantedTo(herald.store, owner.id))}` : "";
  const base = `You are the Studio in the admin panel of Herald, a Discord bot: ${who} builds one ${kind} with you, turn by turn. ${build.what}

Each turn you get ${whose} request and the ${kind}'s code as it is now (they may have changed it by hand since your last reply). ${build.statusNote} When the code should change, reply with a short markdown summary of what you changed, then the complete new code in one \`\`\`js block, and nothing after it. When they only ask a question, answer it in markdown without a code block.

${build.here}${limits}

${LOOKUP_NOTE}

${codeDocs(build.docs)}`;
  return withMonarchPrompt(base, herald.agent.monarchPrompt);
}

/** How an earlier message reads to Claude: its words, and (for the latest replies) its code. `by` is who builds, as stopping is told. */
function earlier(m: StudioMessageRow, withCode: boolean, by: string): Message {
  const text = truncate(m.text, MESSAGE_CHARS);
  if (m.role === "user") return { role: "user", content: text };
  if (m.status === "stopped" && !text) return { role: "assistant", content: `(${by} stopped this reply before it wrote anything.)` };
  const ending = m.status === "stopped" ? `\n\n(${by} stopped this reply before it finished.)` : "";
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
  turn: StudioTurnRequest & { kind: StudioKind; untitled: boolean; status?: string | null; by?: string },
): Message[] {
  const usable = history.filter((m) => m.role === "user" || m.status !== "failed");
  const recent = usable.slice(dropped(usable.length));
  const first = recent.findIndex((m) => m.role === "user"); // a conversation starts with whoever builds
  const kept = first < 0 ? [] : recent.slice(first);
  const coded = kept.findLast((m) => m.role === "assistant" && m.code !== null);
  const messages = kept.map((m) => earlier(m, m === coded, turn.by ?? "The monarch"));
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

/** How a session's build is doing, for its next turn (see Build.status). */
export const turnStatus = (herald: Herald, session: StudioSessionRow, draft: string, events: AdminEvent[]) =>
  BUILDS[session.kind].status(herald, session, draft, events);

/**
 * How the task a session started is doing, for Claude's next turn: running, failing, dormant or ended, its runs, whether
 * it runs `draft` or an earlier version, whether it may issue decrees (not if a task's decree wrote it), its last error and
 * its latest failed runs (from `events`). Short: it goes with every turn. Null if there's no such task.
 */
function taskStatus(herald: Herald, events: AdminEvent[], taskId: string, draft: string): string | null {
  const row = herald.store.getTask(taskId);
  if (!row) return null;
  const failures = failuresOf(herald, taskId);
  const doing =
    row.status !== "active"
      ? `ended (${row.status})`
      : !herald.tasks.has(taskId)
        ? "active but not running (dormant: Herald may be in safe mode)"
        : failures
          ? `running, but its last ${failures} run${failures === 1 ? "" : "s"} failed`
          : "running";
  const failed = failedRuns(events, taskId)
    .slice(-RECENT_FAILURES)
    .map((r) => `- ${r.at}: ${r.error}`)
    .map((line) => truncate(line, STATUS_ERROR_CHARS));
  return [
    `Task ${row.id} ("${row.description}") is ${doing}.`,
    `It has run ${row.runs} time${row.runs === 1 ? "" : "s"}${row.last_run_at ? `, last at ${new Date(row.last_run_at).toISOString()}` : ""}.`,
    row.code === draft ? "It runs the current code." : "It runs an earlier version: the current code hasn't been deployed yet.",
    ...(row.written_by_task
      ? [
          `It can't issue decrees: a decree task ${row.written_by_task} issued wrote its code, so its ctx.decree always throws, whoever changes it.`,
        ]
      : []),
    ...(row.last_error ? [`Last error: ${truncate(row.last_error, STATUS_ERROR_CHARS)}`] : []),
    ...(failed.length ? ["Latest failed runs:", ...failed] : []),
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
 * One turn of a session's chat: stores the message, streams Claude's reply through `emit`, then stores and emits the reply.
 * A reply stopped part way (`signal`) is kept as far as it got, as its words were seen and its cost spent (charged to
 * `askedBy`); nothing is kept once the session is deleted. Claude is asked as the session's owner: a courtier's, with
 * Herald's own model and effort, whatever the session stores.
 */
export async function studioTurn(
  herald: Herald,
  session: StudioSessionRow,
  turn: StudioTurnRequest & { status?: string | null; askedBy: string },
  emit: (event: StudioTurnEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const { store, agent } = herald;
  const owner = sessionOwner(herald, session);
  const history = store.studioMessages(session.id);
  // Until the task has a name, each reply suggests one; the panel takes it only if no name has been typed meanwhile.
  const untitled = !session.title.trim();
  const sent = store.addStudioMessage({ session_id: session.id, role: "user", text: turn.instruction, code: turn.code, cost_usd: 0 });
  emit({ type: "sent", message: shown(sent) });

  const spend = meter(store, turn.askedBy);
  const titles = new TitleLine(untitled);
  let seen = "";
  const pass = (events: StudioTurnEvent[]) => {
    for (const event of events) {
      if (event.type === "text") seen += event.text;
      emit(event);
    }
  };
  const choice = isCourtier(owner) ? {} : { model: session.model ?? undefined, effort: session.effort ?? undefined };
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
        system: [{ type: "text", text: studioSystemPrompt(herald, session.kind, owner), ...CACHED }],
        messages: conversation(history, { ...turn, kind: session.kind, untitled, by: builder(owner).stopped }),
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
