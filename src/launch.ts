import { randomBytes, randomUUID } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { type AdminConfig, ROOT } from "./config/index.ts";

export interface ServeConfig {
  TCP?: Record<string, { HTTPS?: boolean }>;
  Web?: Record<string, { Handlers: Record<string, { Proxy?: string }> }>;
  AllowFunnel?: Record<string, boolean>;
  Foreground?: Record<string, ServeConfig>;
}

interface Sharing {
  origin: string;
  target: string;
  https: string;
  reuse: boolean;
}

/** Check before binding. Only an exact, private, single-handler background rule belongs to Herald. */
export function sharingPlan(admin: AdminConfig, mode: "tailscale" | "funnel", dnsName: string, rules: ServeConfig): Sharing {
  if (!admin.enabled || !admin.discord) throw Error("Set up Discord dashboard login in herald.toml and .env first.");
  if (admin.host !== "127.0.0.1") throw Error('Set admin.host = "127.0.0.1" before sharing.');
  const url = new URL(admin.discord.redirectUri);
  if (!dnsName || url.hostname !== dnsName.toLowerCase().replace(/\.$/, "")) {
    throw Error("admin.public_url must match this device's Tailscale DNS name and the Discord redirect.");
  }
  const port = url.port || "443";
  if (mode === "funnel" && !["443", "8443", "10000"].includes(port)) {
    throw Error("Funnel needs HTTPS port 443, 8443 or 10000 in admin.public_url.");
  }
  const target = `http://127.0.0.1:${admin.port}`;
  const key = `${url.hostname}:${port}`;
  const conflict = () => Error("Conflicting Tailscale rule. Check 'make status' before starting Herald.");
  for (const config of [rules, ...Object.values(rules.Foreground ?? {})]) {
    if (config !== rules && config.TCP?.[port]) throw conflict();
    for (const [name, site] of Object.entries(config.Web ?? {})) {
      if (name.endsWith(`:${port}`) && name !== key) throw conflict();
      if (config.AllowFunnel?.[name] && Object.values(site.Handlers).some((h) => h.Proxy === target)) throw conflict();
    }
  }
  const tcp = rules.TCP?.[port];
  const web = rules.Web?.[key];
  if (rules.AllowFunnel?.[key]) throw conflict();
  if (tcp || web) {
    if (!isDeepStrictEqual(tcp, { HTTPS: true }) || !isDeepStrictEqual(web, { Handlers: { "/": { Proxy: target } } })) {
      throw conflict();
    }
  }
  return { origin: url.origin, target, https: `--https=${port}`, reuse: !!tcp };
}

function status(...args: string[]) {
  const result = Bun.spawnSync(["tailscale", ...args, "--json"], { stderr: "inherit" });
  if (result.exitCode !== 0) throw Error("Could not read Tailscale status.");
  return JSON.parse(result.stdout.toString());
}

// Elevation, when selected, is only for the CLI changing a sharing rule.
function tailscale(...args: string[]) {
  return [...(process.env.TS_SUDO === "1" ? ["sudo"] : []), "tailscale", ...args];
}

function changeServe(...args: string[]) {
  const cmd = tailscale("serve", "--bg", ...args);
  const result = Bun.spawnSync(cmd, { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw Error(`Failed to run ${cmd.join(" ")}. Check 'make status' and Tailscale permissions.`);
}

function currentPlan(admin: AdminConfig, mode: "tailscale" | "funnel") {
  const node = status("status", "--peers=false");
  if (node.BackendState !== "Running") throw Error("Connect Tailscale before starting Herald.");
  return sharingPlan(admin, mode, node.Self.DNSName, status("serve", "status") ?? {});
}

/** Make owns only its foreground process. Normal bun start has no launcher. */
export function prepareLaunch(admin: AdminConfig, mode?: string) {
  if (!mode) return;
  if (mode !== "dev" && mode !== "tailscale" && mode !== "funnel") throw Error("Unknown dashboard mode.");
  let plan: Sharing | undefined;
  if (mode === "dev") {
    // A separate, OS-assigned API port keeps the dev token off the normal Serve route.
    admin = {
      enabled: true,
      host: "127.0.0.1",
      port: 0,
      inboxRetentionDays: admin.inboxRetentionDays,
      token: randomBytes(32).toString("hex"),
    };
  } else {
    plan = currentPlan(admin, mode);
  }

  let child: Bun.Subprocess | undefined;
  let restore = false;
  let tokenFile: string | undefined;
  return {
    admin,
    start(port: number, onExit: (code: number) => void) {
      const stdio = { stdin: "inherit", stdout: "inherit", stderr: "inherit" } as const;
      if (!plan) {
        if (!admin.enabled || !admin.token) throw Error("Missing local development token.");
        if (process.stdout.isTTY) {
          console.log("Temporary local dashboard token for this run:");
          console.log(admin.token);
        } else {
          // Avoid sending the token to a redirected log.
          const path = join(tmpdir(), `herald-${randomUUID()}.token`);
          writeFileSync(path, `${admin.token}\n`, { mode: 0o600, flag: "wx" });
          tokenFile = path;
          console.log(`Temporary local dashboard token saved in ${path}`);
        }
        child = Bun.spawn(["node", "node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "5173", "--strictPort"], {
          ...stdio,
          cwd: join(ROOT, "admin"),
          env: { PATH: process.env.PATH, HOME: process.env.HOME, HERALD_ADMIN_URL: `http://127.0.0.1:${port}` },
        });
      } else {
        // The rules may have changed while Discord was connecting.
        if (mode === "dev" || !isDeepStrictEqual(plan, currentPlan(admin, mode)))
          throw Error("Tailscale configuration changed during startup.");
        const { origin, target, https, reuse } = plan;
        if (mode === "tailscale" && reuse) {
          console.log(`Using existing private Serve route at ${origin}`);
          return;
        }
        if (mode === "funnel") console.warn(`PUBLIC internet dashboard at ${origin}. Press Ctrl+C to stop.`);
        if (reuse) {
          changeServe(https, "off");
          restore = true;
        }
        child = Bun.spawn(tailscale(mode === "funnel" ? "funnel" : "serve", https, target), stdio);
      }
      void child.exited.then(onExit);
    },
    async stop() {
      if (child && child.exitCode === null) {
        child.kill("SIGINT");
        await child.exited;
      }
      if (tokenFile) unlinkSync(tokenFile);
      if (restore && plan) {
        if (currentPlan(admin, "tailscale").reuse) return;
        changeServe(plan.https, plan.target);
        console.log("Restored the private Serve route.");
      }
    },
  };
}
