/** Imports nothing, so the admin API can share it with the panel without pulling the runtime in. */

/** What a running task waits on and how its latest runs went: what the admin panel shows on its card. */
export interface TaskPulse {
  /** The Discord events it listens to. */
  events: string[];
  /** Its repeating timers' periods, in ms. */
  every: number[];
  /** When a timer of its fires next (ms), or null if none is set. */
  nextRunAt: number | null;
  /** Its latest runs since it last started, oldest first: true for each that worked. */
  recentRuns: boolean[];
}
