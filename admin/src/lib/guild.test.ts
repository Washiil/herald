import { expect, test } from "bun:test";
import { guildApi, isScoped, localPath, openStatus, pickServer, scopedPath, scopeOf } from "./guild.ts";

const g = "222222222222222222";
const u = "555555555555555555";

test("a URL names its server and whom the monarch views the panel as, and routes as the page's own path", () => {
	expect(scopeOf(`/guilds/${g}/tasks`)).toEqual({ guild: g, as: undefined });
	expect(scopeOf(`/guilds/${g}/as/${u}/tasks/t1`)).toEqual({ guild: g, as: u });
	expect(scopeOf("/tasks")).toEqual({ guild: undefined, as: undefined });
	expect(localPath(`/guilds/${g}/as/${u}/tasks/t1`)).toBe("/tasks/t1");
	expect(localPath(`/guilds/${g}/overview`)).toBe("/");
	expect(localPath(`/guilds/${g}`)).toBe("/");
	expect(localPath(`/guilds/${g}/guilds`)).toBe("/guilds");
	expect(localPath("/guilds")).toBe("/guilds");
	expect(isScoped("/guilds")).toBe(false);
	expect(isScoped(`/guilds/${g}/as/${u}`)).toBe(true);
});

test("a page's path goes back into a scope, the overview named so", () => {
	expect(scopedPath("/", { guild: g })).toBe(`/guilds/${g}/overview`);
	expect(scopedPath("/users/1", { guild: g, as: u })).toBe(`/guilds/${g}/as/${u}/users/1`);
	expect(scopedPath("/studio?task=t1", { guild: g, as: u })).toBe(`/guilds/${g}/as/${u}/studio?task=t1`);
	expect(scopedPath("/settings#model", { guild: g })).toBe(`/guilds/${g}/settings#model`);
	expect(scopedPath("/tasks", {})).toBe("/tasks");
});

test("a server's API goes under its scope; the host's own stays as it is", () => {
	expect(guildApi("/api/tasks?x=1", { guild: g })).toBe(`/api/guilds/${g}/tasks?x=1`);
	expect(guildApi("/api/events", { guild: g, as: u })).toBe(`/api/guilds/${g}/as/${u}/events`);
	for (const host of ["/api/session", "/api/fleet", "/api/fleet/overview", "/api/fleet/1/stop", "/api/logout", "/api/auth/providers", "/api/bot"])
		expect(guildApi(host, { guild: g, as: u })).toBe(host);
	expect(guildApi("/api/sessionless", { guild: g })).toBe(`/api/guilds/${g}/sessionless`);
	expect(() => guildApi("/api/tasks", {})).toThrow();
});

test("with no server named, the last one opened is picked again, else the first running, else the first", () => {
	const servers = [
		{ id: "1", status: "stopped" },
		{ id: "2", status: "running" },
		{ id: "3", status: "running" },
	];
	expect(pickServer(servers, "3")?.id).toBe("3");
	expect(pickServer(servers, "9")?.id).toBe("2");
	expect(pickServer(servers.slice(0, 1), null)?.id).toBe("1");
	expect(pickServer([], "1")).toBeUndefined();
});

test("the open server's worker is as the latest list says, unavailable once it's left out", () => {
	const loaded = { id: g, status: "running" };
	expect(openStatus(undefined, loaded, g)).toBe("running");
	expect(openStatus([{ id: g, status: "stopped" }], loaded, g)).toBe("stopped");
	expect(openStatus([], loaded, g)).toBe("unavailable");
});
