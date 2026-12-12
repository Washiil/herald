/** Host-side launcher. Only the unprivileged bot receives input or mounts data. */

import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readMonarchPrompt } from "./agent/monarch-prompt.ts";
import { loadEnv } from "./config/env.ts";
import { parseConfig, ROOT } from "./config/index.ts";
import { type ContainerInput, READY } from "./container.ts";
import { prepareLaunch } from "./launch.ts";

const volume = "herald-data";

export function runtimeArgs(podman: boolean, check = false) {
  // A smoke test must never stop or replace the containers or image tags of a running installation.
  const suffix = check ? "-check" : "";
  const name = `herald-secure${suffix}`;
  const network = `herald-network${suffix}`;
  const common = [
    "run",
    "--rm",
    "--pull=never",
    "--read-only",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--ulimit=core=0:0",
    "--ulimit=nofile=4096:4096",
    "--log-driver=none",
    // Both engines can inject proxy credentials even without an env file.
    ...(podman
      ? ["--http-proxy=false", "--read-only-tmpfs=false"]
      : ["HTTP_PROXY", "HTTPS_PROXY", "FTP_PROXY", "NO_PROXY", "ALL_PROXY"].flatMap((key) => [
          `--env=${key}=`,
          `--env=${key.toLowerCase()}=`,
        ])),
  ];
  const unprivileged = [...common, "-i", "--name", name, "--user=1000:1000", "--pids-limit=128"];
  return {
    name,
    image: `localhost/${name}`,
    firewall: `localhost/herald-firewall${suffix}`,
    helper: [
      ...common,
      "-d",
      "--name",
      network,
      "--cap-add=NET_ADMIN",
      "--memory=32m",
      "--pids-limit=16",
      "--tmpfs=/tmp:size=1m,noexec,nosuid,nodev",
    ],
    bot: [...unprivileged, "--cpus=2", "--memory=1g", "--memory-swap=1g", "--tmpfs=/tmp:size=64m,noexec,nosuid,nodev,mode=1777"],
    importer: [...unprivileged, "--network=none", "--entrypoint=sh"],
    data: ["-v", `${volume}:/data`],
  };
}

// Only the offline importer runs this shell command. Limit each process to
// 256 MiB of address space even on Pi kernels without the memory controller.
export const IMPORT_COMMAND = `
  ulimit -v 262144
  cd /data
  test -z "$(ls -A)" || { echo "Volume is not empty" >&2; exit 1; }
  exec tar -xf -
`;

export function memoryProblem(system: string | undefined, user: string | undefined) {
  if (system === undefined) return "Rootless Podman needs cgroup v2. Check /sys/fs/cgroup/cgroup.controllers.";
  if (!system.split(/\s+/).includes("memory"))
    return "The kernel has no active memory controller. On Raspberry Pi OS see docs/setup.md under 'Missing memory.max' before rebooting.";
  if (user !== undefined && !user.split(/\s+/).includes("memory"))
    return "The memory controller is available but not delegated to your systemd user service. See docs/setup.md under 'Missing memory.max'.";
}

function checkPodmanMemory() {
  const uid = process.getuid?.();
  const controllers = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
  const problem = memoryProblem(
    controllers("/sys/fs/cgroup/cgroup.controllers"),
    controllers(`/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/cgroup.controllers`),
  );
  if (problem) throw Error(problem);
}

function settings() {
  // Match native precedence without exporting file secrets to engine or build subprocesses.
  const env = { ...process.env };
  loadEnv(resolve(ROOT, ".env"), env);
  const config = parseConfig(readFileSync(resolve(ROOT, env.HERALD_CONFIG || "herald.toml"), "utf8"), env);
  return { config, key: env.ANTHROPIC_API_KEY };
}

export function publishArgs(admin: ContainerInput["config"]["admin"]) {
  if (admin.host !== "127.0.0.1") throw Error("Set admin.host to 127.0.0.1.");
  return admin.enabled ? ["-p", `127.0.0.1:${admin.port || ""}:8787`] : [];
}

/** Escape terminal controls, including OSC clipboard commands, and bound buffered output on the host. */
export function terminalText(text: string) {
  return text.replace(/\p{Cc}/gu, (char) => (char === "\n" || char === "\t" ? char : "�"));
}

async function relay(stream: ReadableStream<Uint8Array>, out: NodeJS.WriteStream, observe?: (text: string) => Promise<void>) {
  const decoder = new TextDecoder();
  for await (const chunk of stream) {
    const text = terminalText(decoder.decode(chunk, { stream: true }));
    if (!out.write(text)) await once(out, "drain");
    await observe?.(text);
  }
}

async function main(mode: string) {
  const engine = process.env.ENGINE || (Bun.which("podman") ? "podman" : "docker");
  if (engine !== "podman" && engine !== "docker") throw Error("Set ENGINE=podman or ENGINE=docker.");
  const podman = engine === "podman";
  const check = mode === "secure-check";
  const importing = mode === "secure-import";
  const { helper, bot, importer, data, name, image, firewall } = runtimeArgs(podman, check);

  function command(args: string[], show = false) {
    const result = Bun.spawnSync([engine, ...args], { stdout: show ? "inherit" : "pipe", stderr: "inherit" });
    if (!result.success) throw Error(`${engine} ${args[0]} failed. Check the output above.`);
    return result.stdout?.toString().trim() ?? "";
  }
  const rootless = podman
    ? command(["info", "--format", "{{.Host.Security.Rootless}}"]) === "true"
    : command(["info", "--format", "{{json .SecurityOptions}}"]).includes("name=rootless");
  if (!rootless) {
    if (!check) throw Error("Select a rootless Docker context or run rootless Podman without sudo.");
    console.warn("Testing a rootful engine with disposable data only. Real launches require rootless mode.");
  }

  function build(target: string, tag: string) {
    command(["build", "--target", target, "-t", tag, "."], true);
  }
  if (importing) {
    const { config } = settings();
    if (!existsSync(resolve(config.dataRoot, "herald.db"))) throw Error("No guild registry in data_root. Nothing to import.");
    const files = ["herald.db", "herald.db-wal", "herald.db-shm", "guilds"].filter((file) => existsSync(resolve(config.dataRoot, file)));
    build("herald", image);
    // One way only. Never expose the host data directory to a container.
    const archive = Bun.spawn(["tar", "-C", config.dataRoot, "-cf", "-", ...files], { stdout: "pipe", stderr: "inherit" });
    const load = Bun.spawn([engine, ...importer, ...data, image, "-ec", IMPORT_COMMAND], {
      stdin: archive.stdout,
      stdout: "inherit",
      stderr: "inherit",
    });
    if ((await Promise.all([load.exited, archive.exited])).some(Boolean)) throw Error("Import failed. Check the volume before starting.");
    console.log(`Copied guild data to ${volume}. The original directory is unchanged.`);
    return;
  }

  if (podman && rootless && process.platform === "linux" && !process.env.CONTAINER_HOST) checkPodmanMemory();
  let launch: ReturnType<typeof prepareLaunch>;
  let input: ContainerInput;
  if (check) {
    input = {
      config: parseConfig('monarch_id = "123456789012345678"', { DISCORD_TOKEN: "smoke-test" }),
      apiKey: "smoke-test",
      prompt: "test prompt",
    };
  } else {
    const { config, key } = settings();
    if (!key) throw Error("Set a dedicated ANTHROPIC_API_KEY. Host login profiles are never mounted.");
    launch = prepareLaunch(config.admin, mode === "secure" ? undefined : mode.slice("secure-".length));
    if (launch) config.admin = launch.admin;
    input = { config, apiKey: key, prompt: readMonarchPrompt(config.promptPath) };
  }
  const admin = input.config.admin;
  const publish = check ? ["-p", "127.0.0.1::8787"] : publishArgs(admin);
  build("firewall", firewall);
  build("herald", image);
  const id = command([...helper, ...publish, firewall]);
  let child: Bun.Subprocess | undefined;
  let stopping = false;
  let dashboardExit = 0;
  function stop() {
    if (stopping) return;
    stopping = true;
    if (child && child.exitCode === null) {
      // The engine enforces a deadline even when a task blocks Bun's event loop.
      void Bun.spawn([engine, "stop", "-t", "12", name], { stdout: "ignore", stderr: "ignore" }).exited;
    }
  }
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  try {
    // Do not start a task in a namespace where installing the rules failed.
    command(["exec", id, "sh", "-ec", "for i in 1 2 3 4 5; do test ! -f /tmp/ready || exit 0; sleep 1; done; exit 1"]);
    const mapping = publish.length ? command(["port", id, "8787/tcp"]) : "";
    if (publish.length && !/^127\.0\.0\.1:\d+$/.test(mapping)) throw Error("Expected a single loopback port.");
    const port = Number(mapping.split(":")[1]);
    if (admin.enabled && admin.port && admin.port !== port) throw Error("Unexpected published dashboard port.");
    if (stopping) return;
    const run = [engine, ...bot, `--network=container:${id}`];
    const ns = command(["exec", id, "readlink", "/proc/self/ns/net"]);
    if (check) run.push("-v", "/data", "--entrypoint=bun", image, "src/secure-check.ts");
    else run.push(...data, image);
    const proc = Bun.spawn(run, {
      stdin: new Blob([JSON.stringify({ ...input, ns })]),
      stdout: "pipe",
      stderr: "pipe",
    });
    child = proc;
    let ready = false;
    let tail = "";
    await Promise.all([
      relay(proc.stderr, process.stderr),
      relay(proc.stdout, process.stdout, async (text) => {
        if (ready || stopping) return;
        tail += text;
        if (tail.includes(READY)) {
          ready = true;
          if (check) {
            const res = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(5000) });
            if ((await res.text()) !== "ok") throw Error("Container port check failed.");
            console.log("Dashboard port reachable over loopback.");
          } else {
            launch?.start(port, (code) => {
              if (stopping) return;
              dashboardExit = code;
              stop();
            });
          }
        }
        tail = tail.slice(-READY.length);
      }),
    ]);
    const code = await proc.exited;
    if (dashboardExit) throw Error(`Dashboard launcher exited with status ${dashboardExit}.`);
    if (!stopping && (!ready || code)) throw Error(`Herald exited with status ${code}.`);
  } finally {
    stop();
    try {
      await launch?.stop();
    } finally {
      await child?.exited;
      command(["rm", "-f", id]);
    }
  }
}

if (import.meta.main) await main(process.argv[2]!);
