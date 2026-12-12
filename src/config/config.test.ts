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
    dataRoot: "/srv/herald/data",
    dbPath: "/srv/herald/herald.db",
    promptPath: "/srv/herald/prompt.md",
    safeMode: false,
    logLevel: "info",
    blockedByDefault: [],
    admin: { enabled: false, host: "127.0.0.1", port: 8787, inboxRetentionDays: 30 },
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

test("a token-only admin panel needs a HERALD_ADMIN_TOKEN of at least 24 characters", () => {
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

const ADMIN_ENV = { ...ENV, HERALD_ADMIN_TOKEN: "a".repeat(24) };
const DISCORD_ENV = { ...ADMIN_ENV, DISCORD_CLIENT_SECRET: "the-secret" };
const CLIENT_ID = "223456789012345678";
const PUBLIC_URL = 'public_url = "https://herald.example.ts.net"';
/** [admin.discord] with a client id: it goes after the other [admin] keys, as its header ends them. */
const CLIENT = ["[admin.discord]", `client_id = "${CLIENT_ID}"`];

/** An enabled panel whose [admin] section also holds `lines`. */
const withDiscord = (...lines: string[]) => withAdmin("enabled = true", ...lines);

/** The settings a ConfigError message says Discord login is missing. */
const missingForDiscord = (message: string | null) =>
  [...(message ?? "").matchAll(/^- (\S+): missing, but Discord login needs/gm)].map((m) => m[1]);

test("Discord login is on only when its client id, secret and public address are all set; a partial setup is a problem", () => {
  const message = problems(withDiscord(PUBLIC_URL), ADMIN_ENV);
  expect(message).toContain(
    "- DISCORD_CLIENT_SECRET: missing, but Discord login needs admin.discord.client_id, DISCORD_CLIENT_SECRET, admin.public_url together",
  );
  expect(missingForDiscord(message)).toEqual(["admin.discord.client_id", "DISCORD_CLIENT_SECRET"]);
  expect(missingForDiscord(problems(withDiscord(...CLIENT), ADMIN_ENV))).toEqual(["DISCORD_CLIENT_SECRET", "admin.public_url"]);
  expect(missingForDiscord(problems(withDiscord(), DISCORD_ENV))).toEqual(["admin.discord.client_id", "admin.public_url"]);
  expect(missingForDiscord(problems(withDiscord(PUBLIC_URL, ...CLIENT), ADMIN_ENV))).toEqual(["DISCORD_CLIENT_SECRET"]);
  expect(problems(withDiscord("port = 0", PUBLIC_URL), ADMIN_ENV)).toContain("- admin.port"); // listed with the other problems
  expect(problems(withAdmin(PUBLIC_URL), ADMIN_ENV)).toBeNull(); // nothing to set up while the panel is off

  // None of it: the token login alone. All of it: only Discord login, with the default scopes.
  expect(parseConfig(withDiscord(), ADMIN_ENV).admin).not.toHaveProperty("discord");
  expect(parseConfig(withDiscord(PUBLIC_URL, ...CLIENT), DISCORD_ENV).admin).toEqual({
    enabled: true,
    host: "127.0.0.1",
    port: 8787,
    inboxRetentionDays: 30,
    discord: {
      clientId: CLIENT_ID,
      clientSecret: "the-secret",
      scopes: ["identify"],
      redirectUri: "https://herald.example.ts.net/api/auth/discord/callback",
    },
  });
});

test("Discord requires no token and ignores legacy tokens, even with a courtier configured", () => {
  const toml = withDiscord(PUBLIC_URL, ...CLIENT);
  const env = { ...ENV, DISCORD_CLIENT_SECRET: "secret" };
  const admin = parseConfig(toml, env).admin;
  expect(admin).not.toHaveProperty("token");
  expect(admin).toHaveProperty("discord");
  expect(
    parseConfig(withDiscord(PUBLIC_URL, 'courtier_login = "123456789012345678"', ...CLIENT), {
      ...env,
      HERALD_ADMIN_TOKEN: "old",
      HERALD_ADMIN_COURTIER_TOKEN: "old",
    }).admin,
  ).toEqual(admin);
});

test("public_url must be an https origin, and the redirect URI is built from it", () => {
  for (const bad of [
    "http://herald.example.ts.net",
    "https://herald.example.ts.net/panel",
    "herald.example.ts.net",
    "https://me:pw@herald.example.ts.net",
    "https://herald.example.ts.net?x=1",
  ]) {
    expect([bad, problems(withAdmin(`public_url = "${bad}"`))?.includes("- admin.public_url: must be an https origin")]).toEqual([
      bad,
      true,
    ]);
  }
  for (const [given, origin] of [
    ["https://herald.example.ts.net/", "https://herald.example.ts.net"],
    ["https://Herald.Example.ts.net:8443", "https://herald.example.ts.net:8443"],
  ]) {
    const config = parseConfig(withDiscord(`public_url = "${given}"`, ...CLIENT), DISCORD_ENV);
    expect(config.admin).toMatchObject({ discord: { redirectUri: `${origin}/api/auth/discord/callback` } });
  }
});

test("the courtier login needs admin.courtier_login and its own long-enough token together", () => {
  const withCourtier = withDiscord(`courtier_login = "${CLIENT_ID}"`);
  const courtierToken = "c".repeat(24);
  expect(problems(withCourtier, ADMIN_ENV)).toContain("- HERALD_ADMIN_COURTIER_TOKEN: missing, but admin.courtier_login is set");
  expect(problems(withDiscord(), { ...ADMIN_ENV, HERALD_ADMIN_COURTIER_TOKEN: courtierToken })).toContain(
    "- admin.courtier_login: missing, but HERALD_ADMIN_COURTIER_TOKEN is set",
  );
  expect(problems(withCourtier, { ...ADMIN_ENV, HERALD_ADMIN_COURTIER_TOKEN: "short" })).toContain(
    "- HERALD_ADMIN_COURTIER_TOKEN: too short (5 characters",
  );
  expect(problems(withCourtier, { ...ADMIN_ENV, HERALD_ADMIN_COURTIER_TOKEN: ADMIN_ENV.HERALD_ADMIN_TOKEN })).toContain(
    "- HERALD_ADMIN_COURTIER_TOKEN: the same as HERALD_ADMIN_TOKEN",
  );
  expect(problems(withDiscord('courtier_login = "12"'), ADMIN_ENV)).toContain("- admin.courtier_login");

  const admin = parseConfig(withCourtier, { ...ADMIN_ENV, HERALD_ADMIN_COURTIER_TOKEN: courtierToken }).admin;
  expect(admin.enabled && admin.courtierLogin).toEqual({ token: courtierToken, userId: CLIENT_ID });
  expect(parseConfig(withDiscord(), ADMIN_ENV).admin).not.toHaveProperty("courtierLogin");
});

test("Discord scopes default to identify and may be widened, but must be scope names that include it", () => {
  const scoped = (...lines: string[]) => parseConfig(withDiscord(PUBLIC_URL, ...CLIENT, ...lines), DISCORD_ENV).admin;
  expect(scoped()).toMatchObject({ discord: { scopes: ["identify"] } });
  expect(scoped('scopes = ["identify", "guilds.members.read"]')).toMatchObject({
    discord: { scopes: ["identify", "guilds.members.read"] },
  });
  for (const bad of ["[]", '["email"]', '["identify email"]', '["Identify"]']) {
    expect([bad, problems(withAdmin("[admin.discord]", `scopes = ${bad}`))?.includes("- admin.discord.scopes")]).toEqual([bad, true]);
  }
  const message = problems(withAdmin("[admin.discord]", 'client_id = "abc"', 'secret = "x"'))!;
  for (const field of ["admin.discord.client_id", "admin.discord.secret"]) expect(message).toContain(`- ${field}`);
});

test("invalid TOML is a ConfigError", () => {
  expect(() => parseConfig("monarch_id = ", ENV)).toThrow(ConfigError);
});
