import { expect, test } from "bun:test";
import type { AdminEvent } from "$api";
import { describe } from "./activity.ts";

const started = (taskId: string | null): AdminEvent => ({
	seq: 1,
	at: 0,
	type: "command.start",
	data: { id: 12, channelId: "c", text: "summarize #general", userId: "u", messageId: taskId ? null : "m", guildId: "g", taskId },
});

test("the feed says when a task issued the decree that started", () => {
	expect(describe(started(null))).toEqual({ text: "Decree #12 started: “summarize #general”", href: "/decrees/12" });
	expect(describe(started("tq3x9"))).toEqual({ text: "Decree #12 started (issued by task tq3x9): “summarize #general”", href: "/decrees/12" });
});

const mentioned = (handledAs: "ignored" | "task", taskId: string | null): AdminEvent => ({
	seq: 2,
	at: 0,
	type: "message",
	data: { id: 7, at: 0, userId: "u", userName: "zed", guildId: "g", channelId: "c", isDm: false, text: "@herald quote", handledAs, commandId: null, taskId },
});

test("the feed names and opens the task whose command a message was", () => {
	expect(describe(mentioned("task", "tq3x9"))).toEqual({ text: "zed mentioned Herald: “@herald quote” (task tq3x9)", href: "/tasks/tq3x9" });
	expect(describe(mentioned("ignored", null))).toEqual({ text: "zed mentioned Herald: “@herald quote” (ignored)", href: "/users/u" });
});
