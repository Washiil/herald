/**
 * Starting a Studio session's task or saving its order, or changing the one it made: what the title bar's button does and
 * whether it can, and how each outcome reads. Pure, so `bun test` can check it.
 */
import type { StudioKind, StudioOrderResponse, StudioStartResponse, TaskEditResponse } from "$api";

/**
 * A task's: start, a session with no task. again: its task ended, so a new one starts. update: the draft (and maybe the
 * name) goes live. rename: only the name changed, so only the description does, and nothing runs again.
 * An order's: save, a session with no order saves one under its name. resave: its order takes the draft and description.
 */
export type DeployAction = "start" | "again" | "update" | "rename" | "save" | "resave";

export interface DeployFacts {
	kind: StudioKind;
	/** Linked to the task it started, or the order it saved. */
	linked: boolean;
	/** The linked task is still active (an ended one can only be started anew). */
	live: boolean;
	deploying: boolean;
	/** The draft differs from the code the task runs (or the order is saved with). */
	codeChanged: boolean;
	/** The title differs from the task's (or order's) description. */
	titleChanged: boolean;
	empty: boolean;
	problems: number;
	/** The task or order changed elsewhere while the draft had edits, and that isn't settled yet. */
	conflict: boolean;
	/** An order's session has no name for its order yet. */
	unnamed: boolean;
	/** An order's session has no description for it yet (its title). */
	undescribed: boolean;
}

/** Which action the button offers. */
function actionOf(f: DeployFacts): DeployAction {
	if (f.kind === "order") return f.linked ? "resave" : "save";
	if (!f.linked) return "start";
	if (!f.live) return "again";
	return !f.codeChanged && f.titleChanged ? "rename" : "update";
}

/** The button: what it does, and why it can't, if it can't. */
export function deployButton(f: DeployFacts): { action: DeployAction; why: string | null } {
	const action = actionOf(f);
	const why = WHY_NOT[action].find(([blocks]) => blocks(f))?.[1] ?? null;
	return { action, why };
}

const starting: [(f: DeployFacts) => boolean, string][] = [
	[(f) => f.deploying, "Starting…"],
	[(f) => f.empty, "Write the task's code first (or ask Claude for it)."],
	[(f) => f.problems > 0, "Fix the problems in the code first."],
];

/** What stops each action, first match first. */
const WHY_NOT: Record<DeployAction, [(f: DeployFacts) => boolean, string][]> = {
	start: starting,
	again: starting,
	update: [
		[(f) => f.deploying, "Updating…"],
		[(f) => f.conflict, "The task changed elsewhere: compare, then keep yours or load theirs first."],
		[(f) => f.problems > 0, "Fix the problems in the code first."],
		[(f) => !f.codeChanged, "The task already runs this code."],
		[(f) => f.empty, "The task's code can't be empty."],
	],
	rename: [[(f) => f.deploying, "Renaming…"]],
	save: [
		[(f) => f.deploying, "Saving…"],
		[(f) => f.unnamed, "Name the order first: the word it's cast by."],
		[(f) => f.undescribed, "Describe the order first: what it does and its arguments."],
		[(f) => f.empty, "Write the order's code first (or ask Claude for it)."],
		[(f) => f.problems > 0, "Fix the problems in the code first."],
	],
	resave: [
		[(f) => f.deploying, "Saving…"],
		[(f) => f.undescribed, "Describe the order first: what it does and its arguments."],
		[(f) => f.conflict, "The order changed elsewhere: compare, then keep yours or load theirs first."],
		[(f) => f.problems > 0, "Fix the problems in the code first."],
		[(f) => !f.codeChanged && !f.titleChanged, "The order is saved as it is."],
		[(f) => f.empty, "The order's code can't be empty."],
	],
};

/** How a start or update went, as the Run pane shows it; `error` is set when there's a failure to send to the chat. */
export interface DeployOutcome {
	tone: "success" | "info" | "warning" | "danger";
	title: string;
	detail: string | null;
	error: string | null;
}

const STARTED: Record<StudioStartResponse["outcome"], (r: StudioStartResponse) => DeployOutcome> = {
	running: (r) => ({ tone: "success", title: `Started: task ${r.id} is running.`, detail: null, error: null }),
	finished: (r) => ({ tone: "info", title: `Task ${r.id} ran its setup and finished.`, detail: null, error: null }),
	failed: (r) => ({ tone: "danger", title: "The setup failed, so no task was kept.", detail: r.result, error: r.result }),
};

export const startOutcome = (r: StudioStartResponse): DeployOutcome => STARTED[r.outcome](r);

export function updateOutcome(r: TaskEditResponse): DeployOutcome {
	if (r.applied === "renamed") return { tone: "success", title: "Renamed: the task's code runs on as it was.", detail: null, error: null };
	if (r.rolledBack) return { tone: "danger", title: "The new setup failed: the task went back to its previous code and state.", detail: r.result, error: r.result };
	if (r.applied === "saved") return { tone: "info", title: "Saved: it applies on the task's next start (it isn't running now).", detail: null, error: null };
	if (!r.running) return { tone: "info", title: "Updated: the new setup ran and finished the task.", detail: null, error: null };
	return { tone: "success", title: "Updated: the task runs the new code, its progress kept.", detail: null, error: null };
}

export function orderOutcome({ order, created }: StudioOrderResponse): DeployOutcome {
	const title = created ? `Saved: cast it with “@herald ${order.name}”, or once from here to try it.` : `Updated: order ${order.name} runs this code.`;
	return { tone: "success", title, detail: null, error: null };
}

/** What a refusal says nothing was done, for each action. */
const REFUSED: Record<DeployAction, string> = {
	start: "Couldn't start the task.",
	again: "Couldn't start the task.",
	update: "Couldn't change the task.",
	rename: "Couldn't change the task.",
	save: "Couldn't save the order.",
	resave: "Couldn't save the order.",
};

/** Herald refused or couldn't be reached: nothing changed. */
export const refusedOutcome = (action: DeployAction, message: string): DeployOutcome => ({
	tone: "danger",
	title: REFUSED[action],
	detail: message,
	error: null,
});
