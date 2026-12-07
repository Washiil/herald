import { existsSync, readFileSync } from "node:fs";

/** Parses KEY=VALUE lines. Supports comments, blank lines, `export ` prefixes and quoted values. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2]!;
    const quoted = value.match(/^(["'])(.*)\1$/);
    if (quoted) value = quoted[1] === '"' ? quoted[2]!.replace(/\\n/g, "\n") : quoted[2]!;
    else value = value.replace(/\s+#.*$/, "").trim(); // strip trailing comment
    out[m[1]!] = value;
  }
  return out;
}

/**
 * Loads a .env file into process.env. Variables already set in the real environment win. Empty values count as unset, so a blank
 * `ANTHROPIC_API_KEY=` doesn't hide an `ant auth login` profile.
 */
export function loadEnv(path: string): void {
  if (!existsSync(path)) return;
  for (const [key, value] of Object.entries(parseEnv(readFileSync(path, "utf8")))) {
    if (value === "") {
      if (process.env[key] === "") delete process.env[key]; // undo Bun's auto-load of a blank value
      continue;
    }
    if (!process.env[key]) process.env[key] = value;
  }
}
