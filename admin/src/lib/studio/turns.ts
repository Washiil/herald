/** Rules for sending a Studio chat turn. Pure, so `bun test` can check it. */

/** How soon after a Stop a "still answering" refusal is taken to be that stopped turn being stored, and how long to wait then. */
const STOP_SETTLE_MS = 3000;
export const RETRY_MS = 500;

/**
 * Whether a refused turn is worth one more try: Herald said it's still answering (409) just after a Stop, which is the
 * stopped turn being stored, not another turn under way.
 */
export function retriesAfterStop(status: number, stoppedAt: number, now = Date.now()): boolean {
	return status === 409 && now - stoppedAt < STOP_SETTLE_MS;
}
