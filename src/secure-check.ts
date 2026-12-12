/** In-container smoke test. No bot login, real settings, persistent state or Tailscale. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { READY, readContainerInput } from "./container.ts";
import { registry } from "./fleet/storage.ts";

assert.equal(process.getuid!(), 1000);
const status = readFileSync("/proc/self/status", "utf8");
assert.match(status, /^CapEff:\s+0+$/m);
assert.match(status, /^NoNewPrivs:\s+1$/m);
for (const path of [".env", "herald.toml", "prompt.md", ".git", "/var/run/docker.sock"]) assert(!existsSync(path), path);
assert.throws(() => writeFileSync("/app/test-write", "x"));
assert(existsSync("admin/build/index.html"));
const { config, apiKey } = await readContainerInput();
assert.equal(apiKey, "smoke-test");
assert.equal(config.discordToken, "smoke-test");
assert.equal(readFileSync(config.promptPath, "utf8"), "test prompt");
assert(!process.env.DISCORD_TOKEN && !process.env.ANTHROPIC_API_KEY);
registry("/data").close();
assert.equal(readFileSync("/sys/fs/cgroup/memory.max", "utf8").trim(), "1073741824");
assert.equal(readFileSync("/sys/fs/cgroup/pids.max", "utf8").trim(), "128");
const [quota, period] = readFileSync("/sys/fs/cgroup/cpu.max", "utf8").trim().split(" ").map(Number);
assert.equal(quota / period, 2, "missing CPU quota");
const gateway = await fetch("https://discord.com/api/v10/gateway", { signal: AbortSignal.timeout(10000) });
assert(gateway.ok, "Discord gateway unavailable");
const server = Bun.serve({
  hostname: config.admin.host,
  port: config.admin.port,
  fetch() {
    void server.stop();
    return new Response("ok");
  },
});
console.log(READY);
setTimeout(() => process.exit(1), 10000).unref();
console.log("Verified network namespace, UID, capabilities, stdin, mounts, SQLite, resource limits and Discord HTTPS.");
