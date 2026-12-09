import { expect, test } from "bun:test";
import { type DeployFacts, deployButton, orderOutcome, refusedOutcome, startOutcome, updateOutcome } from "./deploy.ts";

const facts = (f: Partial<DeployFacts> = {}): DeployFacts => ({
	kind: "task",
	linked: false,
	live: false,
	deploying: false,
	codeChanged: true,
	titleChanged: false,
	empty: false,
	problems: 0,
	conflict: false,
	unnamed: false,
	undescribed: false,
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

test("each outcome reads as what happened, and failures carry their error to send to the chat", () => {
	const session = { id: 1, kind: "task" as const, task_id: null, order_name: null, title: "", guild_id: null, model: null, effort: null, created_at: 0, updated_at: 0 };
	expect(startOutcome({ id: "t1", outcome: "running", result: "OK", session })).toMatchObject({ tone: "success", error: null });
	expect(startOutcome({ id: null, outcome: "failed", result: "FAILED: boom", session })).toMatchObject({ tone: "danger", error: "FAILED: boom" });
	expect(updateOutcome({ applied: "renamed", rolledBack: false, result: null, running: true }).title).toContain("Renamed");
	expect(updateOutcome({ applied: "live", rolledBack: true, result: "FAILED: bad", running: true })).toMatchObject({ tone: "danger", error: "FAILED: bad" });
	expect(updateOutcome({ applied: "saved", rolledBack: false, result: null, running: false }).title).toContain("next start");
});

test("an order's session saves its order once it's named and has code without problems, then updates it with what changed", () => {
	const order = { kind: "order" as const };
	expect(deployButton(facts(order))).toEqual({ action: "save", why: null });
	expect(deployButton(facts({ ...order, unnamed: true })).why).toContain("Name the order first");
	expect(deployButton(facts({ ...order, undescribed: true })).why).toContain("Describe the order first");
	expect(deployButton(facts({ ...order, empty: true })).why).toContain("Write the order's code first");
	const saved = { ...order, linked: true };
	expect(deployButton(facts(saved))).toEqual({ action: "resave", why: null });
	expect(deployButton(facts({ ...saved, codeChanged: false, titleChanged: true })).why).toBeNull(); // a new description alone
	expect(deployButton(facts({ ...saved, codeChanged: false })).why).toBe("The order is saved as it is.");
	expect(deployButton(facts({ ...saved, conflict: true })).why).toContain("The order changed elsewhere");
	expect(deployButton(facts({ ...saved, undescribed: true })).why).toContain("Describe the order first"); // not "Untitled order"
});

test("an order's save reads as how to cast it, and a refusal as nothing saved", () => {
	const r = (created: boolean) => ({ created, order: { name: "roll-call" } }) as Parameters<typeof orderOutcome>[0];
	expect(orderOutcome(r(true)).title).toContain("@herald roll-call");
	expect(orderOutcome(r(false)).title).toBe("Updated: order roll-call runs this code.");
	expect(refusedOutcome("save", "Taken.")).toMatchObject({ title: "Couldn't save the order.", detail: "Taken." });
});
