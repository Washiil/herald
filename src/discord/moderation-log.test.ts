import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { workScope } from "../util/log.ts";
import { installModerationLog, moderationAction, type QueuedRequest } from "./moderation-log.ts";

test("bans, unbans, kicks and timeouts are named; other requests aren't", () => {
  expect(moderationAction({ method: "PUT", fullRoute: "/guilds/1/bans/22" })).toBe("ban <@22>");
  expect(moderationAction({ method: "DELETE", fullRoute: "/guilds/1/bans/22" })).toBe("unban <@22>");
  expect(moderationAction({ method: "DELETE", fullRoute: "/guilds/1/members/22" })).toBe("kick <@22>");
  const until = "2026-12-09T03:57:00.000Z";
  expect(moderationAction({ method: "PATCH", fullRoute: "/guilds/1/members/22", body: { communication_disabled_until: until } })).toBe(
    `time out <@22> until ${until}`,
  );
  expect(moderationAction({ method: "PATCH", fullRoute: "/guilds/1/members/22", body: { communication_disabled_until: null } })).toBe(
    "lift <@22>'s timeout",
  );
  expect(moderationAction({ method: "PATCH", fullRoute: "/guilds/1/members/22", body: { nick: "pawn" } })).toBeNull();
  expect(moderationAction({ method: "POST", fullRoute: "/channels/5/messages" })).toBeNull();
});

const lines: string[] = [];
const spies = [
  spyOn(console, "log").mockImplementation((line: string) => void lines.push(line)),
  spyOn(console, "warn").mockImplementation((line: string) => void lines.push(line)),
];
afterEach(() => {
  lines.length = 0;
});
afterAll(() => {
  for (const spy of spies) spy.mockRestore();
});

test("a moderation request is logged with the decree or task behind it, and whether Discord took it", async () => {
  class FakeRest {
    queueRequest(request: QueuedRequest): Promise<unknown> {
      return request.fullRoute.endsWith("/33") ? Promise.reject(new Error("Missing Permissions")) : Promise.resolve("ok");
    }
  }
  const rest = new FakeRest();
  installModerationLog(rest);
  installModerationLog(rest); // installing twice doesn't log twice

  await workScope.run("task t0p4c", () => rest.queueRequest({ method: "PUT", fullRoute: "/guilds/1/bans/22", reason: "didn't glaze" }));
  await workScope.run("cmd 270", () => rest.queueRequest({ method: "DELETE", fullRoute: "/guilds/1/members/33" })).catch(() => {});
  await rest.queueRequest({ method: "POST", fullRoute: "/channels/5/messages" });

  expect(lines.map((l) => l.replace(/^\S+ /, ""))).toEqual([
    "INFO [task t0p4c] ban <@22> (didn't glaze)",
    "WARN [cmd 270] kick <@33> failed: Missing Permissions",
  ]);
});
