import { show } from "./text.ts";

export interface ErrorInfo {
  name: string;
  message: string;
  stack?: string;
}

/** What describing something thrown says when describing it throws too. */
const UNDESCRIBABLE = "(a value that threw while being described)";

/**
 * Normalizes anything thrown into a name, message (with any error code) and a short stack, all plain strings: nothing
 * of the value is kept, so nothing of it can run later, wherever the description is shown. Reading and converting its
 * properties runs its getters and hooks, so for something generated code threw, call it as that code's owner (see
 * TaskManager's guard). A stack that isn't a string is left out. If describing it throws too, it says so instead.
 */
export function describeError(err: unknown): ErrorInfo {
  try {
    if (!(err instanceof Error)) return { name: "Thrown", message: show(err) };
    const stack: unknown = err.stack;
    const code: unknown = "code" in err ? err.code : undefined;
    return {
      name: String(err.name),
      message: String(err.message) + (code !== undefined ? ` (code ${String(code)})` : ""),
      ...(typeof stack === "string" && { stack: stack.split("\n").slice(1, 6).join("\n") }),
    };
  } catch {
    return { name: "Thrown", message: UNDESCRIBABLE };
  }
}

/** "Name: message" for an ErrorInfo. */
export function errorLine(e: ErrorInfo): string {
  return `${e.name}: ${e.message}`;
}

/** "Name: message" for anything thrown. */
export function formatError(err: unknown): string {
  return errorLine(describeError(err));
}

/** Just the message of anything thrown, always a string. If reading it throws too, it says so instead. */
export function errorMessage(err: unknown): string {
  try {
    return String(err instanceof Error ? err.message : err);
  } catch {
    return UNDESCRIBABLE;
  }
}
