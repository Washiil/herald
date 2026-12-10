import { expect, test } from "bun:test";
import { ownerNotice } from "./owner.ts";

const queen = { id: "1", name: "queen", avatar: null };
const colden = { id: "2", name: "Colden", avatar: null };

test("the desk says whose a session is, or whose its task is, only when it isn't the viewer's own", () => {
	expect(ownerNotice("1", queen, null)).toBeNull();
	expect(ownerNotice("1", queen, queen)).toBeNull();
	expect(ownerNotice("2", colden, colden)).toBeNull();
	expect(ownerNotice("1", colden, colden)).toBe("Colden's session: it starts and changes their tasks, on Herald's model.");
	expect(ownerNotice("1", queen, colden)).toBe("Linked to Colden's task: what it starts or updates runs as them.");
	expect(ownerNotice("1", { ...colden, name: null }, null)).toBe("Its owner's session: it starts and changes their tasks, on Herald's model.");
	expect(ownerNotice("1", null, null)).toBeNull(); // a new task's, not saved yet: the viewer's
});
