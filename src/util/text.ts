import { inspect, types } from "node:util";

/** Discord caps messages at 2000 characters; chunks stay safely under that. */
const DISCORD_CHUNK_SIZE = 1900;

/**
 * Renders any value as readable text: strings as-is, everything else via util.inspect. Inspecting runs the value's own
 * hooks (an inspect.custom method, a proxy's traps), so call it only where the code that made the value may run: as its
 * owner. Elsewhere use inertText. If inspecting throws, it says so instead.
 */
export function show(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return inspect(value, { depth: 2, maxArrayLength: 50, maxStringLength: 2000, breakLength: 120 });
  } catch {
    return "(a value that threw while being shown)";
  }
}

/** The value of `key` along `o`'s prototype chain if it's a plain data property; an accessor or a proxy on the way gives undefined. */
function dataProperty(o: object, key: PropertyKey): unknown {
  for (let at: object | null = o; at && !types.isProxy(at); at = Object.getPrototypeOf(at)) {
    const found = Object.getOwnPropertyDescriptor(at, key);
    if (found) return "value" in found ? found.value : undefined;
  }
  return undefined;
}

/** Whether `o` has Error.prototype in its prototype chain, found without a proxy's trap. */
function isErrorLike(o: object): boolean {
  for (let at: object | null = o; at && !types.isProxy(at); at = Object.getPrototypeOf(at)) if (at === Error.prototype) return true;
  return false;
}

/** The most of a value inertText gives, so something huge nothing caught doesn't flood the log. */
const INERT_MAX = 2000;

/**
 * Describes a value without running any of its code (no getter, toString, toJSON, inspect hook or proxy trap): for values
 * whose maker is unknown, so nothing of theirs may run (a promise rejected with no handler, an exception nothing caught).
 * Primitives read as String gives them; an error as its name, message and stack, if they're plain data properties; any
 * other object by its kind. Cut to INERT_MAX characters.
 */
export function inertText(value: unknown): string {
  return truncate(inertly(value), INERT_MAX);
}

function inertly(value: unknown): string {
  if (value === null || (typeof value !== "object" && typeof value !== "function")) return String(value);
  if (types.isProxy(value)) return "[a Proxy]";
  if (typeof value === "function") return "[a function]";
  if (Array.isArray(value)) return `[an array of ${value.length}]`;
  const text = (key: PropertyKey) => {
    const found = dataProperty(value, key);
    return typeof found === "string" ? found : undefined;
  };
  if (isErrorLike(value)) {
    const head = `${text("name") ?? "Error"}: ${text("message") ?? ""}`;
    const stack = text("stack");
    return stack ? `${head}\n${stack.split("\n").slice(1, 6).join("\n")}` : head;
  }
  return `[object ${text(Symbol.toStringTag) ?? "Object"}]`;
}

/** Cuts `text` to `max` characters, noting how much was dropped. */
export function truncate(text: string, max = 4000): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]`;
}

/** `text` on one line: trimmed, and each run of whitespace (line breaks, tabs, any kind of space) one space. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Cuts text to one line of at most `max` characters, ending in "…" if anything was cut. */
export function clip(text: string, max: number): string {
  const line = oneLine(text);
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
}

/**
 * Where the first piece of `text` ends, and where the next starts: at its last newline within `size` characters, else
 * its last space (either dropped), so words and mentions stay whole; a single run longer than that is cut at `size`.
 * A separator counts only past half the piece (an early newline would leave a heading on its own) and after some text.
 */
function cut(text: string, size: number): [end: number, next: number] {
  const window = text.slice(0, size + 1);
  for (const separator of ["\n", " "]) {
    const at = window.lastIndexOf(separator);
    if (at > size / 2 && window.slice(0, at).trim()) return [at, at + 1];
  }
  return [size, size];
}

/**
 * Splits text into pieces of at most `size` characters, between lines or words where it can (see cut). A piece that's
 * only whitespace is dropped, as Discord refuses to send one. Always returns at least one piece, "" when there's no text.
 */
export function chunk(text: string, size = DISCORD_CHUNK_SIZE): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > size) {
    const [end, next] = cut(rest, size);
    const piece = rest.slice(0, end);
    if (piece.trim()) out.push(piece);
    rest = rest.slice(next);
  }
  if (rest.trim()) out.push(rest);
  return out.length ? out : [""];
}

/** "a, b, c", or `empty` when there's nothing to list. */
export function listOr(items: string[], empty: string): string {
  return items.length ? items.join(", ") : empty;
}
