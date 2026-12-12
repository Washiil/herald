import { expect, test } from "bun:test";
import type { AdminConfig } from "./config/index.ts";
import { prepareLaunch, type ServeConfig, sharingPlan } from "./launch.ts";

const host = "herald.example.ts.net";
const admin = {
  enabled: true,
  host: "127.0.0.1",
  port: 8787,
  inboxRetentionDays: 30,
  discord: { clientId: "1", clientSecret: "test", scopes: ["identify"], redirectUri: `https://${host}/api/auth/discord/callback` },
} satisfies AdminConfig;
const key = `${host}:443`;
const target = "http://127.0.0.1:8787";
const existing = { TCP: { 443: { HTTPS: true } }, Web: { [key]: { Handlers: { "/": { Proxy: target } } } } };

test("normal startup stays unchanged and dev uses its own port and a fresh local token", () => {
  expect(prepareLaunch(admin)).toBeUndefined();
  const local = prepareLaunch(admin, "dev")!.admin;
  expect(local).toMatchObject({ enabled: true, host: "127.0.0.1", port: 0 });
  expect(local).not.toHaveProperty("discord");
  expect(local.enabled && local.token).toMatch(/^[a-f0-9]{64}$/);
  expect(prepareLaunch(admin, "dev")!.admin).not.toEqual(local);
  expect(admin.port).toBe(8787);
  expect(() => prepareLaunch(admin, "unknown")).toThrow();
});

test("network modes recognize exactly Herald's existing private proxy and respect configured ports", () => {
  expect(sharingPlan(admin, "tailscale", `${host}.`, existing)).toEqual({
    origin: `https://${host}`,
    target,
    https: "--https=443",
    reuse: true,
  });
  const other = { ...admin, port: 8001, discord: { ...admin.discord, redirectUri: `https://${host}:8443/api/auth/discord/callback` } };
  expect(sharingPlan(other, "funnel", host, existing)).toMatchObject({
    target: "http://127.0.0.1:8001",
    https: "--https=8443",
    reuse: false,
  });
  expect(() =>
    sharingPlan({ ...other, discord: { ...other.discord, redirectUri: `https://${host}:8080/` } }, "funnel", host, {}),
  ).toThrow();
});

test("network launch refuses token auth, direct network binds and mismatched or shared rules", () => {
  for (const mode of ["tailscale", "funnel"] as const) {
    expect(() => sharingPlan({ ...admin, discord: undefined, token: "private" }, mode, host, {})).toThrow();
    expect(() => sharingPlan({ ...admin, host: "0.0.0.0" }, mode, host, {})).toThrow();
    expect(() => sharingPlan(admin, mode, "other.ts.net", {})).toThrow();
    const conflicts: ServeConfig[] = [
      { ...existing, AllowFunnel: { [key]: true } },
      { ...existing, Web: { [key]: { Handlers: { "/": { Proxy: target }, "/docs": { Proxy: target } } } } },
      { ...existing, Web: { [key]: { Handlers: { "/": { Proxy: "http://127.0.0.1:9000" } } } } },
      { Foreground: { other: existing } },
      { TCP: existing.TCP },
    ];
    for (const rules of conflicts) expect(() => sharingPlan(admin, mode, host, rules)).toThrow();
  }
});
