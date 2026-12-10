import { inspect } from "node:util";

/** Discord caps messages at 2000 characters; chunks stay safely under that. */
export const DISCORD_CHUNK_SIZE = 1900;

/**
 * Renders any value as readable text: strings as-is, everything else via util.inspect. Inspecting runs the value's own
 * hooks (an inspect.custom method, a proxy's traps), so call it only where the code that made the value may run: as its
 * owner. If inspecting throws, it says so instead.
 */
export function show(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return inspect(value, { depth: 2, maxArrayLength: 50, maxStringLength: 2000, breakLength: 120 });
  } catch {
    return "(a value that threw while being shown)";
  }
}

/** Cuts `text` to `max` characters, noting how much was dropped. */
export function truncate(text: string, max = 4000): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]`;
}

/** Cuts text to one line of at most `max` characters, ending in "…" if anything was cut. */
export function clip(text: string, max: number): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

/** Splits text into pieces of at most `size` characters. Always returns at least one (possibly empty) piece. */
export function chunk(text: string, size = DISCORD_CHUNK_SIZE): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [""];
}

/** "a, b, c", or `empty` when there's nothing to list. */
export function listOr(items: string[], empty: string): string {
  return items.length ? items.join(", ") : empty;
}
