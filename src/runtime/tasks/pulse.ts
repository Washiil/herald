/** Imports nothing, so the admin API can share it with the panel without pulling the runtime in. */

/** What a running task waits on and how its latest runs went: what the admin panel shows on its card. */
export interface TaskPulse {
  /** The command phrases it claims (task.command): what members type after @herald for it to answer. */
  commands: string[];
  /** The events it listens to: Discord's ("messageCreate"), and other tasks' and Herald's ("task:pet.died"). */
  events: string[];
  /** Its repeating timers' periods, in ms. */
  every: number[];
  /** When a timer of its fires next (ms), or null if none is set. */
  nextRunAt: number | null;
  /** Its latest runs since it last started, oldest first: true for each that worked. */
  recentRuns: boolean[];
  /** The task events it has sent since it last started (the latest few), by the names task.on takes ("task:pet.died"). */
  emits: string[];
  /** The task.state keys it lets other tasks read (task.expose). */
  exposes: string[];
  /** Whether a messageCreate listener of its hears Herald's own posts too ({ herald: true }). */
  hearsHerald: boolean;
}
