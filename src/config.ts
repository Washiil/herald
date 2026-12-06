function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var ${name} (see .env.example)`);
  return value;
}

export const config = {
  discordToken: () => required("DISCORD_TOKEN"),
  monarchId: () => required("MONARCH_ID"),
  model: process.env.HERALD_MODEL || "claude-opus-5-5",
  effort: (process.env.HERALD_EFFORT || "medium") as "low" | "medium" | "high" | "xhigh" | "max",
  dbPath: process.env.HERALD_DB || "herald.db",
  safeMode: process.env.HERALD_SAFE_MODE === "1",
};
