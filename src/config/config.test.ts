import { expect, test } from "bun:test";
import { ConfigError, parseConfig } from "./index.ts";

const MONARCH = 'monarch_id = "123456789012345678"';
const ENV = { DISCORD_TOKEN: "token" };

test("a minimal herald.toml gets the defaults, with paths resolved from the root", () => {
  expect(parseConfig(MONARCH, ENV, "/srv/herald")).toEqual({
    discordToken: "token",
    monarchId: "123456789012345678",
    model: "claude-opus-5-5",
    effort: "medium",
    guildId: undefined,
    dbPath: "/srv/herald/herald.db",
    promptPath: "/srv/herald/prompt.md",
    safeMode: false,
    logLevel: "info",
    blockedByDefault: [],
    admin: { enabled: false, host: "0.0.0.0", port: 8787, inboxRetentionDays: 30 },
  });
});

test("every setting can be set, and HERALD_SAFE_MODE=1 overrides safe_mode", () => {
  const toml = `${MONARCH}
model = "claude-sonnet-5-5"
effort = "high"
guild_id = "223456789012345678"
db = "/data/herald.db"
safe_mode = false
log_level = "debug"
[channels]
blocked_by_default = ["323456789012345678"]
`;
  const config = parseConfig(toml, { ...ENV, HERALD_SAFE_MODE: "1" }, "/srv/herald");
  expect(config).toMatchObject({
    model: "claude-sonnet-5-5",
    effort: "high",
    guildId: "223456789012345678",
    dbPath: "/data/herald.db",
    safeMode: true,
    logLevel: "debug",
    blockedByDefault: ["323456789012345678"],
  });
});

/** The ConfigError message parsing `toml` gives, or null if it parses. */
function problems(toml: string, env: Record<string, string> = ENV): string | null {
  try {
    parseConfig(toml, env, "/srv/herald");
    return null;
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return (err as Error).message;
  }
}

test("every problem is reported at once", () => {
  const toml = `monarch_id = "me"\neffort = "huge"\nunknown = 1\n[channels]\nblocked_by_default = ["general"]\n`;
  const message = problems(toml, {})!;
  for (const field of ["monarch_id", "effort", "unknown", "channels.blocked_by_default.0", "DISCORD_TOKEN"]) {
    expect(message).toContain(`- ${field}`);
  }
});

/** A herald.toml with an [admin] section holding `lines`. */
const withAdmin = (...lines: string[]) => [MONARCH, "[admin]", ...lines].join("\n");

test("an enabled admin panel needs a HERALD_ADMIN_TOKEN of at least 24 characters", () => {
  const enabled = withAdmin("enabled = true");
  expect(problems(enabled)).toContain("- HERALD_ADMIN_TOKEN: missing, but admin.enabled is on; make one with `openssl rand -hex 32`");
  expect(problems(enabled, { ...ENV, HERALD_ADMIN_TOKEN: "short" })).toContain(
    "- HERALD_ADMIN_TOKEN: too short (5 characters, at least 24 needed)",
  );
  expect(problems(withAdmin("enabled = true", "port = 0"))).toContain("- HERALD_ADMIN_TOKEN: missing"); // listed with the other problems
  expect(problems(withAdmin("enabled = false"))).toBeNull(); // no token needed while it's off

  const token = "a".repeat(24);
  const toml = withAdmin("enabled = true", 'host = "127.0.0.1"', "port = 9000", "inbox_retention_days = 7");
  expect(parseConfig(toml, { ...ENV, HERALD_ADMIN_TOKEN: token }).admin).toEqual({
    enabled: true,
    host: "127.0.0.1",
    port: 9000,
    inboxRetentionDays: 7,
    token,
  });
});

test("admin settings are checked: unknown keys, ports out of range and retention that isn't a positive whole number", () => {
  const message = problems(withAdmin("port = 70000", "inbox_retention_days = 0", 'password = "x"'))!;
  for (const field of ["admin.port", "admin.inbox_retention_days", "admin.password"]) expect(message).toContain(`- ${field}`);
  expect(problems(withAdmin("port = 0"))).toContain("- admin.port");
  expect(problems(withAdmin("inbox_retention_days = 1.5"))).toContain("- admin.inbox_retention_days");
});

test("invalid TOML is a ConfigError", () => {
  expect(() => parseConfig("monarch_id = ", ENV)).toThrow(ConfigError);
});
