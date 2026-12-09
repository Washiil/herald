/**
 * A task's console output in Herald's log, scoped to the task ("task t1abc"), so the Logs page and the Studio's Run pane
 * show it as it happens. Bounded twice, so a chatty task can't flood the log or push Herald's own lines out of the panel:
 * a run (the setup, or one handler or timer call) writes at most LINES_PER_RUN lines, and the task at most
 * LINES_PER_MINUTE a minute, each limit saying once when it starts dropping lines.
 */
import { type Logger, type LogLevel, logger } from "../../util/log.ts";
import type { ConsoleLevel } from "../sandbox.ts";

export const LINES_PER_RUN = 20;
export const LINES_PER_MINUTE = 60;
const MINUTE_MS = 60_000;

/** The log level each console method writes at. */
const LEVELS: Record<ConsoleLevel, LogLevel> = { log: "info", info: "info", debug: "debug", warn: "warn", error: "error" };

export class TaskConsole {
  private readonly log: Logger;
  /** Lines this run has written. */
  private written = 0;
  /** When this minute's budget started, how much of it is spent, and whether it has said it ran out. */
  private minuteStart = Number.NEGATIVE_INFINITY;
  private minuteLines = 0;
  private minuteNoted = false;

  /** `now` is the clock the minute's budget is kept by. */
  constructor(
    taskId: string,
    private readonly now: () => number = Date.now,
  ) {
    this.log = logger(`task ${taskId}`);
  }

  /** A new run starts: its lines count afresh (the minute's budget doesn't). */
  newRun(): void {
    this.written = 0;
  }

  /** Writes one console line, if this run and this minute have room for it. */
  readonly write = (level: ConsoleLevel, line: string): void => {
    this.written++;
    if (this.written <= LINES_PER_RUN) this.spend(LEVELS[level], line);
    else if (this.written === LINES_PER_RUN + 1) this.spend("info", "(more console lines dropped from this run)");
  };

  /** Writes a line out of this minute's budget; past it, says so once for the minute. */
  private spend(level: LogLevel, text: string): void {
    const now = this.now();
    if (now - this.minuteStart >= MINUTE_MS) {
      this.minuteStart = now;
      this.minuteLines = 0;
      this.minuteNoted = false;
    }
    if (this.minuteLines < LINES_PER_MINUTE) {
      this.minuteLines++;
      this.log[level](text);
    } else if (!this.minuteNoted) {
      this.minuteNoted = true;
      this.log.info(`(console lines dropped: over ${LINES_PER_MINUTE} a minute)`);
    }
  }
}
