import type { Server } from "bun";
import { logger } from "../util/log.ts";
import { clientAddress } from "./auth.ts";

const log = logger("login");
const WINDOW = 60_000;
const PER_ADDRESS = 15;
const TOTAL = 120;

/** One window per login route per server. The global limit also bounds the address map.
 * Log the first refusal for each limit, without allowing floods to fill the log. */
export function loginLimit(method: string) {
  const counts = new Map<string, number>();
  let reset = 0;
  let total = 0;
  return (req: Request, server: Server<undefined>): number => {
    const now = Date.now();
    if (now >= reset) {
      counts.clear();
      total = 0;
      reset = now + WINDOW;
    }
    const address = clientAddress(req, server);
    const count = counts.get(address) ?? 0;
    if (total >= TOTAL) {
      if (total === TOTAL) {
        total++;
        log.warn(`${method} rate limit reached across all clients`);
      }
    } else if (count >= PER_ADDRESS) {
      if (count === PER_ADDRESS) {
        counts.set(address, count + 1);
        log.warn(`${method} rate limit reached for ${address}`);
      }
    } else {
      counts.set(address, count + 1);
      total++;
      return 0;
    }
    return Math.ceil((reset - now) / 1000);
  };
}
