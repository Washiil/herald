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

test("every problem is reported at once", () => {
  const toml = `monarch_id = "me"\neffort = "huge"\nunknown = 1\n[channels]\nblocked_by_default = ["general"]\n`;
  let error: unknown;
  try {
    parseConfig(toml, {}, "/srv/herald");
  } catch (err) {
    error = err;
  }
  expect(error).toBeInstanceOf(ConfigError);
  const message = (error as Error).message;
  for (const field of ["monarch_id", "effort", "unknown", "channels.blocked_by_default.0", "DISCORD_TOKEN"]) {
    expect(message).toContain(`- ${field}`);
  }
});

test("invalid TOML is a ConfigError", () => {
  expect(() => parseConfig("monarch_id = ", ENV)).toThrow(ConfigError);
});
