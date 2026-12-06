import { inspect } from "node:util";

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (
  ...args: string[]
) => (...args: unknown[]) => Promise<unknown>;

/**
 * Parameter names visible to generated code. `process`, `Bun` and `require` are
 * shadowed with `undefined` so code doesn't reach secrets by accident. This is
 * NOT a security boundary: `globalThis` is still reachable.
 */
const PARAMS = ["ctx", "task", "discord", "console", "process", "Bun", "require"] as const;

export interface RunResult {
  ok: boolean;
  value?: unknown;
  logs: string[];
  error?: { name: string; message: string; stack?: string };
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

export function show(value: unknown): string {
  if (typeof value === "string") return value;
  return inspect(value, { depth: 2, maxArrayLength: 50, maxStringLength: 2000, breakLength: 120 });
}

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

/** Compiles `code` as the body of an async function. Throws SyntaxError on bad code. */
export function compile(code: string) {
  return new AsyncFunction(...PARAMS, code);
}

/** Runs generated code, capturing its return value, console output and any error. */
export async function runCode(
  code: string,
  bindings: RunBindings,
  opts: { timeoutMs?: number; logs?: string[] } = {},
): Promise<RunResult> {
  const started = performance.now();
  const logs = opts.logs ?? [];
  const elapsed = () => Math.round(performance.now() - started);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const fn = compile(code);
    const run = fn(bindings.ctx, bindings.task, bindings.discord, captureConsole(logs), undefined, undefined, undefined);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(opts.timeoutMs ?? DEFAULT_TIMEOUT_MS)), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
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

export function describeError(err: unknown): { name: string; message: string; stack?: string } {
  if (err instanceof Error) {
    const stack = err.stack?.split("\n").slice(1, 6).join("\n");
    const extra = "code" in err && err.code !== undefined ? ` (code ${String(err.code)})` : "";
    return { name: err.name, message: err.message + extra, stack };
  }
  return { name: "Thrown", message: show(err) };
}

export function truncate(text: string, max = 4000): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n…[truncated ${text.length - max} chars]`;
}

/** Renders a run result as text for the model. */
export function formatResult(r: RunResult): string {
  const parts: string[] = [];
  if (r.ok) parts.push(`OK in ${r.ms}ms. Return value:\n${show(r.value)}`);
  else parts.push(`FAILED in ${r.ms}ms: ${r.error!.name}: ${r.error!.message}${r.error!.stack ? `\n${r.error!.stack}` : ""}`);
  if (r.logs.length) parts.push(`Console output:\n${r.logs.join("\n")}`);
  return truncate(parts.join("\n\n"));
}
