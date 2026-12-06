import { show } from "./text.ts";

export interface ErrorInfo {
  name: string;
  message: string;
  stack?: string;
}

/** Normalizes anything thrown into a name, message (with any error code) and a short stack. */
export function describeError(err: unknown): ErrorInfo {
  if (err instanceof Error) {
    const stack = err.stack?.split("\n").slice(1, 6).join("\n");
    const extra = "code" in err && err.code !== undefined ? ` (code ${String(err.code)})` : "";
    return { name: err.name, message: err.message + extra, stack };
  }
  return { name: "Thrown", message: show(err) };
}

/** "Name: message" for an ErrorInfo. */
export function errorLine(e: ErrorInfo): string {
  return `${e.name}: ${e.message}`;
}

/** "Name: message" for anything thrown. */
export function formatError(err: unknown): string {
  return errorLine(describeError(err));
}

/** Just the message of anything thrown. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
