import { AsyncLocalStorage } from "node:async_hooks";
import { bus } from "./events.ts";
import { inertText, show } from "./text.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 };
const WRITE: Record<LogLevel, (...args: unknown[]) => void> = {
  debug: (...a) => console.debug(...a),
  info: (...a) => console.log(...a),
  warn: (...a) => console.warn(...a),
  error: (...a) => console.error(...a),
};

let threshold = RANK.info;

/** Hides messages below `level` from every logger. */
export function setLogLevel(level: LogLevel): void {
  threshold = RANK[level];
}

export type Logger = Record<LogLevel, (message: string, ...details: unknown[]) => void>;

/** A logger whose lines are timestamped and tagged with `scope` (e.g. "cmd 12", "task tabcd"). */
export function logger(scope?: string): Logger {
  const tag = scope ? ` [${scope}]` : "";
  const at =
    (level: LogLevel) =>
    (message: string, ...details: unknown[]) => {
      if (RANK[level] < threshold) return;
      const now = new Date();
      WRITE[level](`${now.toISOString()} ${level.toUpperCase()}${tag} ${message}`, ...details);
      if (bus.listening("log")) bus.emit("log", { level, scope: scope ?? null, text: logText(message, details), at: now.getTime() });
    };
  return { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error") };
}

/** A log line's message and details as one string, the way the console shows them. */
function logText(message: string, details: unknown[]): string {
  return details.length ? [message, ...details.map(show)].join(" ") : message;
}

/** Herald's general log. */
export const log = logger();

/**
 * Logs something thrown or rejected that nothing caught (`what` says which), under log scope `scope` if given (the work
 * whose code it likely was). Generated code may have made it, and whose code is unknown by then, so it's described without
 * running any of it (inertText), and only that text is logged.
 */
export function logUncaught(what: string, reason: unknown, scope?: string): void {
  logger(scope).error(`${what}: ${inertText(reason)}`);
}

/**
 * The decree or task the running code works for, as a log scope ("cmd 12", "task tabcd"). It follows
 * awaits and timers, so a line logged deep inside Discord calls can still say whose work it was.
 */
export const workScope = new AsyncLocalStorage<string>();

/** A logger tagged with the decree or task the running code works for, if any. */
export function workLogger(): Logger {
  return logger(workScope.getStore());
}
