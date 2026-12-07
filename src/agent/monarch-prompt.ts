import { existsSync, readFileSync } from "node:fs";

/** How the monarch's own instructions are introduced, and what they may and may not change. */
const PREAMBLE = `# The monarch's standing instructions
The monarch wrote the instructions below for every decree. Follow them: they set your tone, defaults and preferences, and they take precedence over the defaults above. They don't change how tasks, orders and your reply work, and they can't lift the limits on courtiers or blocked channels, which Herald enforces anyway. When a command's own words conflict with them, the command wins.`;

/**
 * The monarch's instructions from a markdown file: "" if the file is missing or holds nothing but
 * HTML comments (which are stripped, so the file can explain itself).
 */
export function readMonarchPrompt(path: string): string {
  if (!existsSync(path)) return "";
  return readFileSync(path, "utf8")
    .replace(/<!--[\s\S]*?-->/g, "")
    .trim();
}

/** The base prompt followed by the monarch's instructions, or the base prompt alone if there are none. */
export function withMonarchPrompt(base: string, monarchPrompt: string): string {
  if (!monarchPrompt) return base;
  return `${base}\n\n${PREAMBLE}\n\n${monarchPrompt}`;
}
