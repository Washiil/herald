import { expect, test } from "bun:test";
import { type DeployFacts, deployButton, refusedOutcome, startOutcome, updateOutcome } from "./deploy.ts";

const facts = (f: Partial<DeployFacts> = {}): DeployFacts => ({
	linked: false,
	live: false,
	deploying: false,
	codeChanged: true,
	titleChanged: false,
	empty: false,
	problems: 0,
	conflict: false,
	...f,
});

test("a session with no task starts one, once there's code without problems; one whose task ended starts again", () => {
	expect(deployButton(facts())).toEqual({ action: "start", why: null });
	expect(deployButton(facts({ empty: true })).why).toContain("Write the task's code first");
	expect(deployButton(facts({ problems: 2 })).why).toContain("Fix the problems");
	expect(deployButton(facts({ codeChanged: false })).why).toBeNull(); // starting anew needs no change
	expect(deployButton(facts({ linked: true, live: false, codeChanged: false }))).toEqual({ action: "again", why: null });
});

test("a live task updates only with new code, no problems, and no unsettled change made elsewhere", () => {
	const live = { linked: true, live: true };
	expect(deployButton(facts(live))).toEqual({ action: "update", why: null });
	expect(deployButton(facts({ ...live, codeChanged: false })).why).toBe("The task already runs this code.");
	expect(deployButton(facts({ ...live, conflict: true })).why).toContain("keep yours or load theirs first");
	expect(deployButton(facts({ ...live, deploying: true })).why).toBe("Updating…");
});

test("only a new name renames the task, which nothing else stops: its code doesn't run again", () => {
	const live = { linked: true, live: true, codeChanged: false, titleChanged: true };
	expect(deployButton(facts(live))).toEqual({ action: "rename", why: null });
	expect(deployButton(facts({ ...live, conflict: true, problems: 3 })).why).toBeNull();
	expect(deployButton(facts({ ...live, codeChanged: true })).action).toBe("update"); // new code too: it all goes live
});

test("each outcome reads as what happened, failures carry their error to send to the chat, and a refusal says nothing changed", () => {
	const session = { id: 1, kind: "task" as const, task_id: null, order_name: null, title: "", guild_id: null, model: null, effort: null, created_at: 0, updated_at: 0 };
	expect(startOutcome({ id: "t1", outcome: "running", result: "OK", session })).toMatchObject({ tone: "success", error: null });
	expect(startOutcome({ id: null, outcome: "failed", result: "FAILED: boom", session })).toMatchObject({ tone: "danger", error: "FAILED: boom" });
	expect(updateOutcome({ applied: "renamed", rolledBack: false, result: null, running: true }).title).toContain("Renamed");
	expect(updateOutcome({ applied: "live", rolledBack: true, result: "FAILED: bad", running: true })).toMatchObject({ tone: "danger", error: "FAILED: bad" });
	expect(updateOutcome({ applied: "saved", rolledBack: false, result: null, running: false }).title).toContain("next start");
	expect(refusedOutcome("again", "Herald is offline.")).toMatchObject({ title: "Couldn't start the task.", detail: "Herald is offline." });
	expect(refusedOutcome("rename", "Gone.")).toMatchObject({ title: "Couldn't change the task.", detail: "Gone." });
});
