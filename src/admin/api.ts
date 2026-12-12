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
  OutboundDmRow,
  StudioMessageRow,
  StudioSessionChanges,
  StudioSessionRow,
  TaskRow,
  UsageTotals,
} from "../db/schema.ts";
// From its own file, not the tasks barrel: the panel type-checks this, and the barrel reaches Bun-only code.
import type { TaskPulse } from "../runtime/tasks/pulse.ts";
import type { EventType, HeraldEvents } from "../util/events.ts";

export type { Effort, ModelChoice } from "../config/schema.ts";
export type {
  CommandStatus,
  HandledAs,
  InboundRow,
  OutboundDmRow,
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

/** POST /api/logout (which also clears the session cookie) */
export interface LoggedOut {
  ok: true;
}

/** GET /api/auth/providers (needs no session): the enabled login method. */
export interface ProvidersResponse {
  token: boolean;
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

/** Spend charged to a user: what they asked the panel's AI, their decrees, their tasks' ctx.ai calls; anything unattributed is the monarch's. */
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

/**
 * GET /api/users?limit: everyone Herald has heard from, the latest seen first, up to `limit` (at most and by default 1000);
 * `truncated` says there were more.
 */
export interface UsersResponse {
  users: UserSummary[];
  truncated: boolean;
}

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
  /** The powers the monarch has granted them, by key, in the registry's order (courtiers only: none for anyone else). */
  powers: string[];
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

/** A decree in a list: its row without the code, with who gave it (the monarch, for older rows without a giver). */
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
  /** The statuses on them (ctx.status), in every server, the oldest first. */
  statuses: UserStatus[];
  /** What Herald remembers about them, the most recent first. */
  notes: UserNote[];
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

/** A status on a user (ctx.status) in one server: since when, until when (null: until cleared), and whose code set it last. */
export interface UserStatus {
  guildId: string;
  /** The server's name, if Herald can see it. */
  guild: string | null;
  name: string;
  since: number;
  until: number | null;
  by: Person;
  /** The task whose code set it, if a task's did. */
  byTask: string | null;
}

/** DELETE /api/users/:id/statuses/:guild/:name: whether they had it (it's announced to the server's tasks as cleared). */
export interface StatusCleared {
  cleared: boolean;
}

/**
 * A note Herald keeps on a user: what was said, when, who said it, and the decree that saved it. The court may read them;
 * the monarch adds, edits and deletes them (an edit is the monarch's words, saved then: the note keeps only its id).
 */
export interface UserNote {
  id: number;
  /** Plain text on one line, 1 to 200 characters. */
  text: string;
  at: number;
  by: Person;
  /** The decree that saved it; null if it was saved or last edited in the panel. */
  commandId: number | null;
}

/** POST /api/users/:id/notes (answered with the new UserNote) and PUT /api/users/:id/notes/:note (with the note as edited). */
export interface NoteRequest {
  text: string;
}

/** DELETE /api/users/:id/notes/:note */
export interface NoteDeleted {
  deleted: boolean;
}

/** POST and DELETE /api/users/:id/court */
export interface CourtChange {
  inCourt: boolean;
  /** False if they were already in the court (an appointment then just renames them). */
  changed: boolean;
  /** For a dismissal: how many of their tasks were cancelled. */
  cancelledTasks?: number;
}

/** A power the monarch may grant a courtier (court/powers.ts), as the panel offers it. */
export interface PowerInfo {
  /** How it's named everywhere it's stored or sent. */
  key: string;
  /** Its checkbox's label. */
  label: string;
  /** What it lets the courtier do, in one plain line: under its checkbox. */
  summary: string;
  /** What Claude is told it lets the courtier do, and what it doesn't, word for word. */
  about: string;
  /** What granting it risks beyond what it says, shown beside its checkbox; null for most. */
  warning: string | null;
}

/** GET /api/powers: every power the monarch may grant, in the registry's order: a new one needs no change to the panel. */
export interface PowersResponse {
  powers: PowerInfo[];
}

/** PUT /api/users/:id/powers: every power a courtier is to have from now on, by key (none for []). The monarch's alone. */
export interface PowersRequest {
  powers: string[];
  /**
   * The powers the panel last saw them with: if they've changed since (in another tab, say), nothing is saved, and the
   * answer is a 409, so a page left open can't undo what was granted elsewhere.
   */
  seen: string[];
}

/** PUT /api/users/:id/powers: the powers they have now, by key, in the registry's order. */
export interface PowersChange {
  powers: string[];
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
  /** The name of the channel it was given in, if Herald can see it. */
  channelName: string | null;
}

/**
 * GET /api/tasks: running ones, dormant ones (active but not running, e.g. in safe mode), and ones that
 * finished, errored or were cancelled in the last week.
 */
export type TasksResponse = TaskSummary[];

/** GET /api/tasks/:id: its code and state, and the latest decrees it issued (ctx.decree), newest first. */
export type TaskDetail = Omit<TaskSummary, "code"> & Pick<TaskRow, "code"> & { state: unknown; issued: DecreeSummary[] };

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

/** POST /api/tasks/:id/cancel */
export interface TaskCancelled {
  cancelled: true;
}

/**
 * POST /api/studio/sessions/:id/start: a task from the session's code, made as a decree makes one, in a server Herald is in
 * (the one DM decrees act on, if left out), for whoever's code it is: the courtier owning the task it's linked to, else the
 * session's courtier, else the monarch. A courtier's runs as theirs, held to courtier limits.
 */
export interface StudioStartRequest {
  code: string;
  description: string;
  guildId?: string;
}

/**
 * POST /api/studio/sessions/:id/start: how its setup went: it's running; it ran and finished (task.done()); or it failed
 * (`result` is the setup's outcome and console output, as text). Started, the session is linked to it (`session`: its task,
 * the code it runs as the draft's base, and its server); failed, it's gone (`id` null) and the session stays as it was. A
 * session whose task is still running is refused (409): update it instead.
 */
export type StudioStartResponse = {
  outcome: "running" | "finished" | "failed";
  id: string | null;
  result: string;
  session: StudioSessionHead;
};

/** GET /api/guilds: the servers Herald is in; `home` is the one DM decrees (and new Studio tasks) act on. */
export type GuildsResponse = { id: string; name: string; icon: string | null; home: boolean }[];

/**
 * How a server's worker is doing: running; starting up; stopped by the monarch (it stays stopped, restarts of Herald
 * included, until they start it); crashed (being retried, or given up on); or unavailable (Discord hasn't sent the server
 * yet, or it's in an outage).
 */
export type WorkerStatus = "running" | "starting" | "stopped" | "crashed" | "unavailable";

/** What the monarch may do to a server's worker: POST /api/fleet/:id/start, /stop or /restart (answering its FleetServer). */
export type WorkerAction = "start" | "stop" | "restart";

/** A server as the panel's switcher lists it. */
export interface FleetServer {
  id: string;
  name: string;
  /** Versioned Discord CDN URL from the gateway cache. */
  icon: string | null;
  status: WorkerStatus;
  /** Its member count, as Discord last said; null if it hasn't. */
  members: number | null;
}

/**
 * GET /api/fleet (the host's, not a server's): the servers the signed-in user may open, by name. The monarch gets every
 * server Herald is in, whatever its worker is doing; a courtier only those running whose court they're in.
 */
export type FleetResponse = FleetServer[];

/** GET /api/summary (a server's own, the monarch's): the server at a glance, for the Guilds page. */
export interface GuildSummary {
  /** How many courtiers its court has. */
  courtiers: number;
  /** Its active tasks: how many, and of those how many are failing (running, latest runs failed) or dormant (not running). */
  tasks: { active: number; failing: number; dormant: number };
  /** Decrees in the last 24 hours, and how many failed. */
  decrees: { decrees: number; failed: number };
  /** What Claude cost, in USD, today and over the last 7 days. */
  spend: { today: number; lastSevenDays: number };
  model: ModelChoice;
}

/** One server on the Guilds page: as the switcher lists it, with its worker's health and, while it runs, its summary. */
export interface FleetGuild extends FleetServer {
  /** When its worker came up (ms); null while it isn't running. */
  since: number | null;
  /** Its worker's latest crash, until it has run a minute without one; `retryAt` null once Herald has given up retrying. */
  crash: { error: string; at: number; failures: number; retryAt: number | null } | null;
  /** Null while it isn't running, or if its worker didn't answer in time. */
  summary: GuildSummary | null;
}

/** GET /api/fleet/overview (the monarch's): every server Herald is in. */
export type FleetOverviewResponse = FleetGuild[];

/** A Studio session without its code (draft and base): what saving one answers. */
export type StudioSessionHead = Omit<StudioSessionRow, "draft" | "base">;

/**
 * GET /api/studio/sessions?limit: the sessions touched last first, each with how many chat messages it has, what they cost
 * and whose it is (the monarch is shown everyone's, a courtier only their own).
 */
export type StudioSessionsResponse = (StudioSessionHead & { messages: number; cost: number; owner: Person })[];

/** A message of a Studio chat as the panel shows it: a reply's code comes with Herald's problems with it, and what it looked up. */
export type StudioMessage = Omit<StudioMessageRow, "lookups"> & { problems: CodeProblem[]; lookups: string[] };

/** GET /api/studio/sessions/:id: the session, its draft and base, whose it is, and its chat (oldest first). */
export type StudioSessionDetail = StudioSessionRow & { owner: Person; messages: StudioMessage[] };

/**
 * POST /api/studio/sessions/:id/turn: what's asked, and the code in the editor as it is now (hand edits count). Its owner's
 * or the monarch's to send; Claude builds for the session's owner.
 */
export interface StudioTurnRequest {
  instruction: string;
  code: string;
}

/**
 * POST /api/studio/sessions/:id/turn answers with newline-delimited JSON, one event per line, as Claude writes:
 * `sent`, the message asked as stored; `title`, a name for a task that has none (the panel takes it only if none has
 * been typed); `lookup`, something Claude looked up (by its label); `text`, the next piece of the reply; and last `reply`, the reply as stored (done, stopped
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

/** DELETE /api/studio/sessions/:id (its task stays as it is) */
export interface StudioSessionDeleted {
  deleted: true;
}

/** POST /api/studio/sessions: a session for a new task, made once something is typed (answers with its head). */
export interface StudioSessionCreate {
  title?: string;
  draft?: string;
}

/**
 * POST /api/studio/open: the signed-in person's latest session on a task, or a new one of theirs starting from the task's
 * description and code (its draft and base both the task's code). Answers with its head. A courtier may open only their own tasks.
 */
export interface StudioOpenRequest {
  taskId: string;
}

/**
 * PATCH /api/studio/sessions/:id: only what changed (answers with its head). `base` is the task's live code as the draft last
 * matched it; a null model or effort goes back to Herald's own. A courtier's session always asks with Herald's own (a model
 * or effort for it is refused), and links only to its owner's tasks.
 */
export type StudioSessionPatch = StudioSessionChanges;

/** What one AI request spent, recorded in usage with source "admin", under whoever asked. */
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

/**
 * POST /api/ai/code: the editor's current code (`code`, saved or not) by default the stored one. Anyone in the court may have
 * any task explained; a courtier may have changes proposed only for their own.
 */
export interface CopilotRequest {
  taskId: string;
  instruction: string;
  mode: "change" | "explain";
  code?: string;
}

/** POST /api/ai/code in "change" mode: proposed code, never applied (saving it goes through PUT /api/tasks/:id). */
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
