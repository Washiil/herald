import { expect, test } from "bun:test";
import { parseConfig } from "./config/index.ts";
import { prepareLaunch } from "./launch.ts";
import { IMPORT_COMMAND, memoryProblem, publishArgs, runtimeArgs, terminalText } from "./secure.ts";

test("missing memory controls distinguish kernel support from systemd delegation", () => {
  expect(memoryProblem(undefined, undefined)).toContain("cgroup v2");
  expect(memoryProblem("cpu pids", "pids")).toContain("kernel");
  expect(memoryProblem("cpu memory pids", "pids")).toContain("delegated");
  expect(memoryProblem("cpu memory pids", "memory pids\n")).toBeUndefined();
  expect(memoryProblem("cpu memory pids", undefined)).toBeUndefined();
});

test("container output cannot send terminal control sequences to the launcher", () => {
  expect(terminalText("\x1b]52;c;data\x07\r\u009b\n\t")).toBe("�]52;c;data���\n\t");
});

for (const podman of [false, true]) {
  test(`${podman ? "Podman" : "Docker"} keeps disposable checks separate from the running bot`, () => {
    const live = runtimeArgs(podman);
    const check = runtimeArgs(podman, true);
    expect(check.name).not.toBe(live.name);
    expect(check.bot).toContain(check.name);
    expect(check.helper).not.toContain("herald-network");
    expect(check.image).not.toBe(live.image);
    expect(check.firewall).not.toBe(live.firewall);
  });

  test(`${podman ? "Podman" : "Docker"} runs the bot without host paths, credentials or firewall privileges`, () => {
    const { helper, bot, importer, data } = runtimeArgs(podman);
    for (const args of [helper, bot, importer]) {
      expect(args).toContain("--read-only");
      expect(args).toContain("--cap-drop=ALL");
      expect(args).toContain("--security-opt=no-new-privileges");
      expect(args.join(" ")).not.toMatch(/--privileged|--network=host|--env-file|TOKEN|SECRET|API_KEY|\.sock|--mount| -v /);
    }
    expect(helper).toContain("--cap-add=NET_ADMIN");
    expect(helper).toContain("--memory=32m");
    expect(importer).toContain("--entrypoint=sh");
    expect(importer).toContain("--network=none");
    expect(importer).toContain("--user=1000:1000");
    expect(IMPORT_COMMAND).toContain("ulimit -v 262144");
    expect(importer.join(" ")).not.toMatch(/--memory|--cpus|--cap-add/);
    expect(bot.join(" ")).not.toContain("--cap-add");
    expect(bot).toContain("--user=1000:1000");
    expect(bot).toContain("--memory=1g");
    expect(bot).toContain("--pids-limit=128");
    expect(data).toEqual(["-v", "herald-data:/data"]);
    if (podman) {
      expect(bot).toContain("--http-proxy=false");
      expect(bot).toContain("--read-only-tmpfs=false");
    }
  });
}

test("a disabled dashboard stays private and development never inherits the shared port", () => {
  const { admin } = parseConfig('monarch_id = "123456789012345678"', { DISCORD_TOKEN: "test" });
  expect(publishArgs(admin)).toEqual([]);
  const dev = prepareLaunch(admin, "dev")!.admin;
  expect(publishArgs(dev)).toEqual(["-p", "127.0.0.1::8787"]);
  expect(publishArgs({ ...dev, port: 9001 })).toEqual(["-p", "127.0.0.1:9001:8787"]);
  expect(() => publishArgs({ ...dev, host: "0.0.0.0" })).toThrow("127.0.0.1");
});
