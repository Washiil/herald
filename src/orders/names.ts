import type { OrderRow } from "../db/schema.ts";

/** Words built-in commands start with; an order can't be named after one. Keep in step with builtins/. */
export const RESERVED_NAMES = new Set([
  "help",
  "commands",
  "tasks",
  "stop",
  "court",
  "add",
  "remove",
  "code",
  "history",
  "cost",
  "costs",
  "spend",
  "orders",
  "forget",
  "the",
  "block",
  "unblock",
  "blocked",
]);

const NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** Returns why `name` can't be an order name, or null if it's fine. */
export function invalidOrderName(name: string): string | null {
  if (!NAME.test(name))
    return "Order names are one word: lowercase letters, digits and dashes, starting with a letter, up to 32 characters.";
  if (RESERVED_NAMES.has(name)) return `"${name}" is a built-in command, so it can't be an order name.`;
  return null;
}

/**
 * If `command` starts with a saved order's name, returns the order and the rest of the text as its
 * arguments ("summary 6 hours" → order "summary", args "6 hours").
 */
export function matchOrder(command: string, lookup: (name: string) => OrderRow | null): { order: OrderRow; args: string } | null {
  const m = command.trim().match(/^(\S+)(?:\s+([\s\S]*))?$/);
  if (!m) return null;
  const name = m[1]!.toLowerCase();
  if (!NAME.test(name)) return null;
  const order = lookup(name);
  return order ? { order, args: (m[2] ?? "").trim() } : null;
}

/** How long a cast order may run before it's reported as timed out. */
export const ORDER_TIMEOUT_MS = 120_000;
