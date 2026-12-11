import * as discord from "discord.js";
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
  /**
   * The return value as text, shown where the code ran (as whoever it ran for): the value itself is never kept, as
   * showing it later, elsewhere, would run its hooks (an inspect.custom method, a thenable) as someone else.
   */
  shown?: string;
  logs: string[];
  error?: ErrorInfo;
  ms: number;
}

/** What generated code is handed besides `discord` (discord.js itself, bound here) and its console. */
export interface RunBindings {
  ctx: unknown;
  task?: unknown;
}

const DEFAULT_TIMEOUT_MS = 60_000;
const MAX_LOG_LINES = 200;

/** The console methods generated code gets. */
export type ConsoleLevel = "log" | "info" | "warn" | "error" | "debug";

/** A console that keeps lines in `logs` (up to MAX_LOG_LINES), and hands every line to `onLog` too, if given. */
function captureConsole(logs: string[], onLog?: (level: ConsoleLevel, line: string) => void) {
  const push =
    (level: ConsoleLevel) =>
    (...args: unknown[]) => {
      const line = args.map(show).join(" ");
      onLog?.(level, line);
      if (logs.length >= MAX_LOG_LINES) return;
      logs.push(level === "log" ? line : `[${level}] ${line}`);
    };
  return { log: push("log"), info: push("info"), warn: push("warn"), error: push("error"), debug: push("debug") };
}

/** The name generated code is compiled under (a sourceURL after its last line), so its stack frames can be told from Herald's. */
const GENERATED_SOURCE = "generated-code";
/**
 * The lines JavaScriptCore's Function constructor puts before the body's first line (its `async function anonymous(…`
 * header and the line its parameters end on): a frame's line, less these, is the code's own. sandbox.test.ts pins it.
 */
const WRAPPER_LINES = 2;
const GENERATED_FRAME = new RegExp(`${GENERATED_SOURCE}:(\\d+):(\\d+)`);
/** How many frames a failed run's stack keeps. */
const MAX_FRAMES = 5;

/**
 * Compiles `code` as the body of an async function. Throws CodeBlockedError if it contains a
 * blocked pattern (see court/code-guard.ts) and SyntaxError if it doesn't parse. Its stack frames
 * name GENERATED_SOURCE, so codeFrames keeps them and drops Herald's.
 */
function compile(code: string) {
  checkCode(code);
  return new AsyncFunction(...PARAMS, `${code}\n//# sourceURL=${GENERATED_SOURCE}`);
}

/**
 * A stack's frames in generated code, its lines counted as that code's ("at f (line 2:31)"): what helps fix it, for
 * Claude and the panel alike. Herald's own frames, and with them its install's absolute paths, are left out; undefined if
 * none is left.
 */
function codeFrames(stack: string): string | undefined {
  const frames = stack
    .split("\n")
    .slice(1)
    .filter((f) => GENERATED_FRAME.test(f))
    .slice(0, MAX_FRAMES)
    .map((f) => f.replace(GENERATED_FRAME, (_, line: string, column: string) => `line ${Number(line) - WRAPPER_LINES}:${column}`));
  return frames.length ? frames.join("\n") : undefined;
}

/** Where code doesn't parse: the engine's message, and the 1-based line and column within `code` when they can be found. */
export interface SyntaxProblem {
  message: string;
  line?: number;
  column?: number;
}

/** The same function `compile` builds, as source, so a parser can point into it: `code` starts on line 2. */
const wrapped = (code: string) => `async function generated(${PARAMS.join(", ")}) {\n${code}\n}`;
/**
 * Only ever parses: `macro: false` stops it running macros. Without it, code that closes the wrapper early
 * and imports something `with { type: "macro" }` would be executed by the transpiler itself, past every guard.
 */
const transpiler = new Bun.Transpiler({ loader: "js", macro: false } as unknown as Bun.TranspilerOptions);

/** What the transpiler says when code reaches a macro import: it parsed as more than the one function. */
const MACROS_DISABLED = "Macros are disabled";
const OUTSIDE_FUNCTION = "The code closes its function early: a decree's or task's code is one function body, so it can't import anything.";

/**
 * Why `code` doesn't parse, or null if it does. Nothing is run or kept. The engine's SyntaxError has
 * the clearer message but no position, so Bun's transpiler, given the same function, finds where.
 */
export function syntaxProblem(code: string): SyntaxProblem | null {
  try {
    new AsyncFunction(...PARAMS, code);
    return null;
  } catch (err) {
    if (!(err instanceof SyntaxError)) throw err;
    const found = transpilerError(code);
    if (found?.message === MACROS_DISABLED) return { message: OUTSIDE_FUNCTION };
    return { message: err.message, ...positionIn(code, found?.position) };
  }
}

interface BuildMessage {
  message: string;
  position?: { line: number; column: number } | null;
}

/** The transpiler's first complaint about the wrapped code, if any. */
function transpilerError(code: string): BuildMessage | null {
  try {
    transpiler.transformSync(wrapped(code));
    return null;
  } catch (err) {
    // A BuildMessage carries its position; several come wrapped in an AggregateError.
    return ((err as { errors?: unknown[] }).errors?.[0] ?? err) as BuildMessage;
  }
}

/** A position in the wrapped code, as a 1-based line (and column) in `code`. */
function positionIn(code: string, position: BuildMessage["position"]): { line?: number; column?: number } {
  if (!position) return {};
  const codeLine = position.line - 1;
  // An error at the wrapper's closing brace (code that ends too soon) is shown on the code's last line, without a column.
  const line = Math.min(Math.max(codeLine, 1), code.split("\n").length);
  return line === codeLine ? { line, column: position.column } : { line };
}

/**
 * Runs generated code, capturing its return value, console output and any error. `onLog` also gets each console line,
 * including those written later by callbacks the code set up (a task's handlers).
 */
export async function runCode(
  code: string,
  bindings: RunBindings,
  opts: { timeoutMs?: number; onLog?: (level: ConsoleLevel, line: string) => void } = {},
): Promise<RunResult> {
  const started = performance.now();
  const logs: string[] = [];
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const elapsed = () => Math.round(performance.now() - started);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const fn = compile(code);
    const run = fn(bindings.ctx, bindings.task, discord, captureConsole(logs, opts.onLog), undefined, undefined, undefined);
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new TimeoutError(timeoutMs)), timeoutMs);
    });
    const value = await Promise.race([run, timeout]);
    return { ok: true, shown: show(value), logs, ms: elapsed() };
  } catch (err) {
    return { ok: false, logs, error: describeError(err, codeFrames), ms: elapsed() };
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
  if (r.ok) parts.push(`OK in ${r.ms}ms. Return value:\n${r.shown}`);
  else parts.push(`FAILED in ${r.ms}ms: ${errorLine(r.error!)}${r.error!.stack ? `\n${r.error!.stack}` : ""}`);
  if (r.logs.length) parts.push(`Console output:\n${r.logs.join("\n")}`);
  return truncate(parts.join("\n\n"));
}
