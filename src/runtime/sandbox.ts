import { checkCode } from "../court/index.ts";
import { describeError, type ErrorInfo, errorLine } from "../util/errors.ts";
import { show, truncate } from "../util/text.ts";

const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>;

/**
 * Parameter names visible to generated code. `process`, `Bun` and `require` are
 * shadowed with `undefined` as well as blocked by name (court/code-guard.ts), so code
 * doesn't reach secrets by accident. This is NOT a security boundary.
 */
const PARAMS = ["ctx", "task", "discord", "console", "process", "Bun", "require"] as const;

export interface RunResult {
  ok: boolean;
  value?: unknown;
  logs: string[];
  error?: ErrorInfo;
  timedOut?: boolean;
  ms: number;
}

export interface RunBindings {
  ctx: unknown;
  task?: unknown;
  discord?: unknown;
}

export const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_LOG_LINES = 200;

function captureConsole(logs: string[]) {
  const push =
    (level: string) =>
    (...args: unknown[]) => {
      if (logs.length >= MAX_LOG_LINES) return;
      const line = args.map(show).join(" ");
      logs.push(level === "log" ? line : `[${level}] ${line}`);
    };
  return { log: push("log"), info: push("info"), warn: push("warn"), error: push("error"), debug: push("debug") };
}

/**
 * Compiles `code` as the body of an async function. Throws CodeBlockedError if it contains a
 * blocked pattern (see court/code-guard.ts) and SyntaxError if it doesn't parse.
 */
export function compile(code: string) {
  checkCode(code);
  return new AsyncFunction(...PARAMS, code);
}

/** Runs generated code, capturing its return value, console output and any error. */
export async function runCode(code: string, bindings: RunBindings, opts: { timeoutMs?: number; logs?: string[] } = {}): Promise<RunResult> {
  const started = performance.now();
  const logs = opts.logs ?? [];
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const elapsed = () => Math.round(performance.now() - started);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const fn = compile(code);
    const run = fn(bindings.ctx, bindings.task, bindings.discord, captureConsole(logs), undefined, undefined, undefined);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(timeoutMs)), timeoutMs);
    });
    const value = await Promise.race([run, timeout]);
    return { ok: true, value, logs, ms: elapsed() };
  } catch (err) {
    return { ok: false, logs, error: describeError(err), timedOut: err instanceof TimeoutError, ms: elapsed() };
  } finally {
    clearTimeout(timer);
  }
}

class TimeoutError extends Error {
  constructor(ms: number) {
    super(`Timed out after ${ms}ms (the code may still be running in the background)`);
    this.name = "TimeoutError";
  }
}

/** Renders a run result as text for the model. */
export function formatResult(r: RunResult): string {
  const parts: string[] = [];
  if (r.ok) parts.push(`OK in ${r.ms}ms. Return value:\n${show(r.value)}`);
  else parts.push(`FAILED in ${r.ms}ms: ${errorLine(r.error!)}${r.error!.stack ? `\n${r.error!.stack}` : ""}`);
  if (r.logs.length) parts.push(`Console output:\n${r.logs.join("\n")}`);
  return truncate(parts.join("\n\n"));
}
