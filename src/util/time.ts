/** One day in milliseconds. */
export const DAY_MS = 86_400_000;

/** Local midnight at the start of `now`'s day, in ms: where "today" begins for spend and decree counts. */
export function startOfDay(now = new Date()): number {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  return +midnight;
}
