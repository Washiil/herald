/**
 * The admin API's request and response shapes, shared with the panel (the SvelteKit app in admin/).
 * Types only: importing this pulls no bot code into the panel's bundle. Database rows are sent as
 * they're stored (snake_case, typed in src/db/schema.ts); everything worked out here is camelCase.
 */

import type { Effort, ModelChoice } from "../config/schema.ts";
import type {
  BlockedChannelRow,
  CodeEntry,
  CommandRow,
  InboundRow,
  OrderRow,
  OutboundDmRow,
  StudioKind,
  StudioMessageRow,
  StudioSessionChanges,
  StudioSessionRow,
  TaskRow,
  UsageTotals,
} from "../db/schema.ts";
import type { TaskPulse } from "../runtime/tasks/pulse.ts";
import type { EventType, HeraldEvents } from "../util/events.ts";
import type { EndStatus } from "../util/outcome.ts";

export type { Effort, ModelChoice } from "../config/schema.ts";
export type {
  CommandStatus,
  HandledAs,
  InboundRow,
  OutboundDmRow,
  StudioKind,
  StudioMessageRow,
  StudioMessageStatus,
  StudioSessionRow,
  TaskStatus,
} from "../db/schema.ts";
export type { TaskPulse } from "../runtime/tasks/pulse.ts";
export type { EndStatus } from "../util/outcome.ts";

/**
 * Every error response's body. `issues` lists what was wrong with a request body or query that failed
 * validation; `problems`, what's wrong with code sent to be saved.
 */
export interface ApiError {
  error: string;
  issues?: { path: (string | number)[]; message: string }[];
  problems?: CodeProblem[];
}

/** POST /api/login */
export interface LoginRequest {
  token: string;
}

/**
 * Who the panel is signed in as. Their role is looked up on every request, so appointing or dismissing
 * them changes their session at once.
 */
export interface SessionUser {
  id: string;
  name: string;
  /** An image URL, or null for none (the token login has no Discord profile). */
  avatar: string | null;
  role: Exclude<Role, "stranger">;
}

/**
 * POST /api/login (which also sets the session cookie) and GET /api/session; without a session (or with a wrong token) both
 * answer 401. GET /api/session names the user as the rest of the panel does (a courtier by their court name).
 */
export interface SessionResponse {
  authenticated: true;
  user: SessionUser;
}

/** GET /api/auth/providers (needs no session): the ways to sign in besides the token. */
export interface ProvidersResponse {
  discord: boolean;
}

/**
 * GET /api/bot (needs no session, as the login page shows it too): Herald as Discord shows it, for the panel's brand.
 * Both null until Herald has logged in to Discord.
 */
export interface BotResponse {
  name: string | null;
  /** An image URL; null too if Herald has no picture of its own (the panel shows its mark instead). */
  avatar: string | null;
}

/**
 * Why /login was sent back to, as its `?error=`, when signing in with Discord failed: it isn't set up, the login ran out
 * or didn't start in this browser, the person declined, Discord failed, or they aren't in the court.
 */
export type LoginError = "discord-off" | "state" | "denied" | "discord" | "not-in-court";

/** Whether Herald is up and connected (part of the overview). */
export interface Health {
  /** Whether Herald is logged in to Discord. */
  ready: boolean;
  /** The gateway's heartbeat round trip, in ms (-1 until the first heartbeat). */
  pingMs: number;
  uptimeSeconds: number;
  /** The process's resident memory, in bytes. */
  memoryBytes: number;
  guilds: number;
}

/** One message of GET /api/events (a server-sent event stream): a bus event, numbered and stamped when the panel saw it. */
export type AdminEvent = { [K in EventType]: { seq: number; at: number; type: K; data: HeraldEvents[K] } }[EventType];

/** Spend on one local day (YYYY-MM-DD) from one source: "decree", "ai" (ctx.ai) or "admin" (this panel's AI features). */
export interface DaySpend {
  day: string;
  source: string;
  cost: number;
  calls: number;
}

export interface ModelSpend {
  model: string;
  cost: number;
  calls: number;
  input: number;
  output: number;
}

/** Spend charged to a user: their decrees, their tasks' ctx.ai calls; anything unattributed is the monarch's. */
export interface UserSpend {
  userId: string;
  cost: number;
  calls: number;
}

/** Decrees given on one local day (YYYY-MM-DD), and how many of them failed. */
export interface DayDecrees {
  day: string;
  decrees: number;
  failed: number;
}

/** Someone who gave decrees lately, for the overview. */
export interface ActiveUser {
  userId: string;
  name: string | null;
  avatar: string | null;
  role: Role;
  decrees: number;
  failed: number;
  /** What they were charged over the same days. */
  spend: number;
}

/** GET /api/overview */
export interface OverviewResponse {
  health: Health;
  /** The model and effort decrees use now. */
  model: ModelChoice;
  spend: { today: UsageTotals; lastSevenDays: UsageTotals; previousSevenDays: UsageTotals; allTime: UsageTotals };
  /** Decrees in the last 24 hours and the 24 before, with how many failed. */
  decrees: { lastDay: { decrees: number; failed: number }; dayBefore: { decrees: number; failed: number } };
  /** Every active task, running or not (dormant, e.g. Herald started in safe mode), oldest first. */
  liveTasks: TaskSummary[];
  /** The last 30 days. */
  spendByDay: DaySpend[];
  /** The last 30 days (days without decrees left out). */
  decreesByDay: DayDecrees[];
  /** The latest few decrees. */
  recentDecrees: DecreeSummary[];
  /** Decrees that failed in the last 24 hours, newest first (a few). */
  failedDecrees: DecreeSummary[];
  /** Who gave the most decrees in the last 7 days. */
  activeUsers: ActiveUser[];
}

/**
 * GET /api/usage?days=N, or ?from=YYYY-MM-DD&to=YYYY-MM-DD (both included): days as Herald counts them, in its
 * own time zone. The last 30 days by default.
 */
export interface UsageResponse {
  /** The range resolved, in ms: Herald's midnight starting the first day, and the one ending the last. */
  from: number;
  to: number;
  byDay: DaySpend[];
  byModel: ModelSpend[];
  byUser: (UserSpend & { name: string | null; avatar: string | null })[];
  /** All time, not just the range. */
  topCommands: { id: number; text: string; cost: number }[];
  /** All time, not just the range. */
  topTasks: { id: string; description: string; calls: number; cost: number }[];
}

export type Role = "monarch" | "courtier" | "stranger";

/** GET /api/users lists these. */
export interface UserSummary {
  id: string;
  /** Their court name, else the display name they last wrote to Herald with, else what Discord's cache knows. */
  name: string | null;
  /** Their Discord picture, if Discord's cache has them. */
  avatar: string | null;
  role: Role;
  /** When they joined the court (courtiers only). */
  courtSince: number | null;
  decrees: number;
  /** How many of their decrees failed. */
  failedDecrees: number;
  activeTasks: number;
  spend: number;
  /** Their latest message to Herald or decree. */
  lastSeen: number | null;
}

/** Someone a row is about (who gave a decree, who owns a task), as a list shows them. */
export interface Person {
  id: string;
  name: string | null;
  avatar: string | null;
}

/** A decree or order cast in a list: its row without the code, with who gave it (the monarch, for older rows without a giver). */
export type DecreeSummary = Omit<CommandRow, "code"> & { cost: number; by: Person };

/** A task in a list: its row without code or state. */
export type TaskSummary = Omit<TaskRow, "code" | "state"> & {
  running: boolean;
  /** Its failures in a row, while running. */
  failures: number | null;
  /** Its owner (the monarch, for a task without one). */
  owner: Person;
  /** What it waits on and how its latest runs went, while running. */
  pulse: TaskPulse | null;
};

/** An order in a list: its row without the code, with its owner (the monarch, for one without). */
export type OrderSummary = Omit<OrderRow, "code"> & { owner: Person };

/**
 * A stretch of a user's history, newest first: their messages, their decrees and the DMs Herald sent them, all reaching
 * back to the same time (so nothing in it lacks the message or reply it goes with). GET /api/users/:id/history?before=
 * (ms) gives the stretch before that.
 */
export interface UserHistory {
  messages: InboundRow[];
  /** The DMs Herald sent them. */
  dms: OutboundDmRow[];
  recentDecrees: DecreeSummary[];
  /** Where the next, older stretch starts (its `before`), or null if this goes back to the start. */
  older: number | null;
}

/** How many items of each kind a user's whole history holds: the conversation's filters, counted over all of it. */
export interface HistoryCounts {
  /** Their messages, their decrees not given by a logged message, and Herald's DMs to them. */
  all: number;
  decrees: number;
  failed: number;
  /** Messages answered by a built-in command. */
  builtin: number;
  /** DMs Herald sent them. */
  dms: number;
}

/** GET /api/users/:id: who they are, and their latest history. */
export interface UserDetail extends UserSummary, UserHistory {
  historyCounts: HistoryCounts;
  tasks: TaskSummary[];
  orders: OrderSummary[];
  /** The last 30 days. */
  spendByDay: DaySpend[];
}

/** GET /api/members?q=: people to appoint, found by name, mention or id among the server's members and everyone Herald has heard from. */
export interface MemberMatch {
  id: string;
  /** The name they go by in the server (or Herald's name for them). */
  name: string;
  /** Their Discord username, when they were found in the server. */
  username: string | null;
  avatar: string | null;
  role: Role;
  bot: boolean;
}

/** POST /api/users/:id/court */
export interface AppointRequest {
  name: string;
}

/** POST and DELETE /api/users/:id/court */
export interface CourtChange {
  inCourt: boolean;
  /** False if they were already in the court (an appointment then just renames them). */
  changed: boolean;
  /** For a dismissal: how many of their tasks were cancelled. */
  cancelledTasks?: number;
}

/** A message addressed to Herald, as it was logged, with its channel's name. */
export type InboxMessage = InboundRow & {
  /** The channel's name, if Herald can see it (null for a DM, or a channel it can't see). */
  channelName: string | null;
  /** Who sent it, named as everywhere in the panel; `user_name` is what they were called on Discord when they sent it. */
  from: Person;
};

/** GET /api/inbox?userId&isDm&handledAs&before&limit (`before` is a message id). */
export type InboxResponse = InboxMessage[];

/** GET /api/decrees?before&status&limit (`before` is a decree id; `status` is running, ok, error (failed) or declined) */
export type DecreesResponse = DecreeSummary[];

/** GET /api/decrees/:id */
export interface DecreeDetail extends DecreeSummary {
  code: CodeEntry[];
  /** Every task it started, whatever became of them. */
  tasks: TaskSummary[];
  /** The logged message that gave it, if any. */
  message: InboxMessage | null;
  /** The name of the channel it was given in, if Herald can see it ("admin panel" for an order cast from there). */
  channelName: string | null;
}

/**
 * GET /api/tasks: running ones, dormant ones (active but not running, e.g. in safe mode), and ones that
 * finished, errored or were cancelled in the last week.
 */
export type TasksResponse = TaskSummary[];

/** GET /api/tasks/:id */
export type TaskDetail = Omit<TaskSummary, "code"> & Pick<TaskRow, "code"> & { state: unknown };

/** GET /api/orders */
export type OrdersResponse = OrderSummary[];

/** GET /api/orders/:name */
export type OrderDetail = OrderSummary & Pick<OrderRow, "code">;

/** A model the panel offers, with its price in USD per million tokens. */
export interface ModelOption {
  id: string;
  label: string;
  note: string;
  input: number;
  output: number;
}

/** GET, PUT and DELETE /api/settings/model: the model decrees (and every other Claude call) use. */
export interface ModelSettings {
  /** What's used now. */
  current: ModelChoice;
  /** herald.toml's, used when nothing was chosen here. */
  defaults: ModelChoice;
  models: ModelOption[];
  efforts: readonly Effort[];
}

/** PUT /api/settings/model: one of `models` (or herald.toml's model) and an effort. Applies to the next Claude call, and outlives restarts. */
export type ModelRequest = ModelChoice;

/** GET /api/channels/blocked: each with its name now, if Herald can see it (else the one it had when blocked), and whether it can. */
export type BlockedChannelsResponse = (BlockedChannelRow & { seen: boolean })[];

/** POST /api/channels/blocked: a channel id, <#mention> or name in the server Herald acts on. */
export interface BlockRequest {
  channel: string;
}

/** POST /api/channels/blocked and DELETE /api/channels/blocked/:id */
export interface BlockChange {
  id: string;
  name: string | null;
  /** False if it was already blocked (or, for an unblock, wasn't). */
  changed: boolean;
}

/** GET /api/logs: the latest log lines, oldest first. */
export type LogsResponse = AdminEvent[];

/** Something that stops code from running: a pattern Herald refuses, or a syntax error. Lines and columns are 1-based. */
export interface CodeProblem {
  kind: "blocked" | "syntax";
  message: string;
  line?: number;
  column?: number;
}

/** POST /api/code/validate {code}: nothing is run. */
export interface ValidateResponse {
  ok: boolean;
  problems: CodeProblem[];
}

/** PUT /api/tasks/:id: new code, state keys, or both (state alone reruns the current code with those keys set); a description alone renames it. */
export interface TaskEditRequest {
  code?: string;
  description?: string;
  /** task.state keys to set before the new setup runs; the others keep their values. */
  state?: Record<string, unknown>;
}

/** PUT /api/tasks/:id and POST /api/tasks/:id/restart */
export interface TaskEditResponse {
  /**
   * "live": the new setup ran now. "saved": the task isn't running (e.g. safe mode), so it takes effect on the next start.
   * "renamed": only the description changed, and nothing ran.
   */
  applied: "live" | "saved" | "renamed";
  /** The new setup failed, so the task went back to its previous code and state (see `running` for whether it runs). */
  rolledBack: boolean;
  /** The setup run's outcome and console output, as text (live only). */
  result: string | null;
  /** Whether the task is running afterwards (a setup may finish it). */
  running: boolean;
}

/** POST /api/tasks: a new task of the monarch's, from code, in a server (the one DM decrees act on, if left out). */
export interface TaskCreateRequest {
  code: string;
  description: string;
  guildId?: string;
}

/**
 * POST /api/tasks: the new task's id and how its setup went: it's running; it ran and finished (task.done()); or it
 * failed, and the task is kept as errored (as a decree's would be), not running. `result` is the setup's outcome and
 * console output, as text.
 */
export interface TaskCreateResponse {
  id: string;
  outcome: "running" | "finished" | "failed";
  result: string;
}

/** POST /api/studio/sessions/:id/start: a task from the session's code, as POST /api/tasks makes one. */
export type StudioStartRequest = TaskCreateRequest;

/**
 * POST /api/studio/sessions/:id/start: how its setup went. Started (running or finished), the session is linked to it
 * (`session`: its task, the code it runs as the draft's base, and its server); failed, it's gone (`id` null) and the
 * session stays as it was. A session whose task is still running is refused (409): update it instead.
 */
export type StudioStartResponse = { outcome: TaskCreateResponse["outcome"]; id: string | null; result: string; session: StudioSessionHead };

/** GET /api/guilds: the servers Herald is in; `home` is the one DM decrees (and new Studio tasks) act on. */
export type GuildsResponse = { id: string; name: string; home: boolean }[];

/**
 * PUT /api/orders/:name: answers with the saved order. The order keeps its owner, so a courtier's keeps
 * courtier limits, and that courtier may still change or delete it afterwards, monarch's edits included.
 */
export interface OrderEditRequest {
  code: string;
  description?: string;
}

/**
 * POST /api/orders: a new order of the monarch's, saved under `name` (one lowercase word, not a built-in command's). Its
 * code is checked like any order's. Answers with the order; refused (409) if an order already has that name.
 */
export interface OrderCreateRequest {
  name: string;
  description: string;
  code: string;
}

/**
 * POST /api/studio/sessions/:id/order: saves the session's order in one step: a new one under `name` (as POST /api/orders
 * makes it), or, once the session has one, its own (the same name) updated (as PUT /api/orders/:name). Either way the
 * session is linked to it, with the code it saved as the draft's base.
 */
export type StudioOrderRequest = OrderCreateRequest;
export interface StudioOrderResponse {
  order: OrderDetail;
  /** Whether it was new (else updated). */
  created: boolean;
  session: StudioSessionHead;
}

/**
 * POST /api/orders/:name/cast: casts the saved order once, as the monarch casting it from a DM to Herald would (held to a
 * courtier's limits if a courtier saved it), in `guildId`'s server (the home one if left out), with `args` as the words
 * after its name. It's logged as a decree. What it replies (ctx.message.reply, or ctx.channel.send in the channel it was
 * cast in) comes back to the panel instead of being posted; anything else it does, it does for real.
 */
export interface OrderCastRequest {
  args: string;
  guildId?: string;
}
export interface OrderCastResponse {
  /** Whether it worked (status "ok"). */
  ok: boolean;
  /** How it ended: it worked, it failed, or one of Herald's guards declined it (courtier limits, blocked channels or code). */
  status: EndStatus;
  /** What it ended with, as the decree log has it. */
  outcome: string;
  /** What it returned or why it failed, and its console output, as text. */
  result: string;
  /** What it replied, in order: each message's text (with a note of any embeds or files). */
  replies: string[];
  ms: number;
  /** What its ctx.ai calls cost. */
  cost: number;
  /** The decree it's logged as. */
  decreeId: number;
}

/** A Studio session without its code (draft and base): what saving one answers. */
export type StudioSessionHead = Omit<StudioSessionRow, "draft" | "base">;

/** GET /api/studio/sessions?limit: the sessions touched last first, each with how many chat messages it has and what they cost. */
export type StudioSessionsResponse = (StudioSessionHead & { messages: number; cost: number })[];

/** A message of a Studio chat as the panel shows it: a reply's code comes with Herald's problems with it, and what it looked up. */
export type StudioMessage = Omit<StudioMessageRow, "lookups"> & { problems: CodeProblem[]; lookups: string[] };

/** GET /api/studio/sessions/:id: the session, its draft and base, and its chat (oldest first). */
export type StudioSessionDetail = StudioSessionRow & { messages: StudioMessage[] };

/** POST /api/studio/sessions/:id/turn: what the monarch asks, and the code in the editor as it is now (hand edits count). */
export interface StudioTurnRequest {
  instruction: string;
  code: string;
}

/**
 * POST /api/studio/sessions/:id/turn answers with newline-delimited JSON, one event per line, as Claude writes:
 * `sent`, the monarch's message as stored; `title`, a name for a task that has none (the panel takes it only if the
 * monarch hasn't typed one); `lookup`, something Claude looked up (by its label); `text`, the next piece of the reply; and last `reply`, the reply as stored (done, stopped
 * or failed), its code split from its words and checked; `ping` every 15 seconds says it's still going, and means nothing
 * else. Closing the request stops Claude.
 */
export type StudioTurnEvent =
  | { type: "ping" }
  | { type: "sent"; message: StudioMessage }
  | { type: "title"; title: string }
  | { type: "lookup"; label: string }
  | { type: "text"; text: string }
  | { type: "reply"; message: StudioMessage };

/** POST /api/studio/sessions: a session for a new task (or order, by `kind`), made once something is typed (answers with its head). */
export interface StudioSessionCreate {
  kind?: StudioKind;
  title?: string;
  draft?: string;
}

/**
 * POST /api/studio/open: a task's (or an order's) latest session, or a new one starting from its description and code (its
 * draft and base both that code). Answers with its head.
 */
export type StudioOpenRequest = { taskId: string } | { orderName: string };

/**
 * PATCH /api/studio/sessions/:id: only what changed (answers with its head). `base` is the task's or order's live code as the
 * draft last matched it; a null model or effort goes back to Herald's own. `kind` may change only while the session is linked
 * to no task or order (409 else). An order is linked by saving it (POST /api/studio/sessions/:id/order), not here.
 */
export type StudioSessionPatch = Omit<StudioSessionChanges, "orderName">;

/** What one AI request spent, recorded in usage with source "admin". */
export interface AiSpend {
  cost: number;
  calls: number;
}

/** A chart Claude suggests for an answer's table. */
export interface Chart {
  type: "bar" | "line";
  /** Columns of the table. */
  x: string;
  y: string[];
}

/** One earlier question of an Ask conversation and the answer it got. */
export interface AskTurn {
  question: string;
  answer: string;
}

/** POST /api/ai/ask: a question, after up to 8 earlier turns of the conversation (so a follow-up makes sense). */
export interface AskRequest {
  question: string;
  history?: AskTurn[];
}

/** POST /api/ai/ask */
export interface AskResponse extends AiSpend {
  /** Markdown. */
  answer: string;
  /** The last successful query's result. */
  table?: { columns: string[]; rows: unknown[][] };
  chart?: Chart;
  /** Every query Claude ran, in order. */
  queries: string[];
}

/** POST /api/ai/code: the editor's current code (`code`, saved or not) by default the stored one. */
export interface CopilotRequest {
  kind: "task" | "order";
  /** A task id or an order name. */
  id: string;
  instruction: string;
  mode: "change" | "explain";
  code?: string;
}

/** POST /api/ai/code in "change" mode: proposed code, never applied (saving it goes through the PUT routes). */
export interface CopilotChange extends AiSpend {
  code: string;
  /** Markdown: what changed. */
  summary: string;
  /** What would stop the proposed code from running; it's returned anyway, to show in the diff. */
  problems: CodeProblem[];
}

/** POST /api/ai/code in "explain" mode */
export interface CopilotExplanation extends AiSpend {
  explanation: string;
}

/** POST /api/ai/triage {commandId} or {taskId} */
export interface TriageResponse extends AiSpend {
  /** Markdown: the likely cause and fix. */
  diagnosis: string;
  /** An instruction for the copilot's change mode, when a code change would fix it. */
  suggestedInstruction?: string;
}
