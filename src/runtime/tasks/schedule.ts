type Timer = ReturnType<typeof setTimeout>;

/** setTimeout overflows past ~24.8 days. */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;

/**
 * Runs `fn` at `target` (a ms timestamp), or right away if it's past. Delays beyond setTimeout's
 * limit are covered by re-arming. The pending timer is kept in `timers` so it can be cleared.
 */
export function scheduleAt(target: number, fn: () => void, timers: Set<Timer>): void {
  const delay = Math.max(0, target - Date.now());
  const timer = setTimeout(
    () => {
      timers.delete(timer);
      if (delay > MAX_TIMEOUT_MS) scheduleAt(target, fn, timers);
      else fn();
    },
    Math.min(delay, MAX_TIMEOUT_MS),
  );
  timers.add(timer);
}
