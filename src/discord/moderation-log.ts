import { errorMessage } from "../util/errors.ts";
import { workLogger } from "../util/log.ts";

const SNOWFLAKE = String.raw`\d+`;
const BAN = new RegExp(`^/guilds/${SNOWFLAKE}/bans/(${SNOWFLAKE})$`);
const MEMBER = new RegExp(`^/guilds/${SNOWFLAKE}/members/(${SNOWFLAKE})$`);

/** A Discord API request as discord.js queues it. */
export interface QueuedRequest {
  method: string;
  fullRoute: string;
  body?: unknown;
  reason?: string;
}

/** A request that bans, unbans, kicks or times out a member, in words ("ban <@1>"), or null for anything else. */
export function moderationAction({ method, fullRoute, body }: QueuedRequest): string | null {
  const verb = method.toUpperCase();
  const banned = fullRoute.match(BAN)?.[1];
  if (banned && verb === "PUT") return `ban <@${banned}>`;
  if (banned && verb === "DELETE") return `unban <@${banned}>`;
  const member = fullRoute.match(MEMBER)?.[1];
  if (!member) return null;
  if (verb === "DELETE") return `kick <@${member}>`;
  if (verb !== "PATCH" || !body || typeof body !== "object" || !("communication_disabled_until" in body)) return null;
  const until = (body as { communication_disabled_until: unknown }).communication_disabled_until;
  return until ? `time out <@${member}> until ${until}` : `lift <@${member}>'s timeout`;
}

/**
 * Patches discord.js's REST layer so every ban, unban, kick and timeout is logged, with the decree or
 * task that made it and whether Discord accepted it. Install it before the REST guard, so a request
 * the guard refuses is never logged as an action.
 */
export function installModerationLog(rest: object): void {
  const proto = Object.getPrototypeOf(rest) as {
    queueRequest: (request: QueuedRequest) => Promise<unknown>;
    __heraldModerationLogged?: boolean;
  };
  if (Object.hasOwn(proto, "__heraldModerationLogged")) return;
  const original = proto.queueRequest;
  proto.queueRequest = async function (this: unknown, request) {
    const action = moderationAction(request);
    if (!action) return original.call(this, request);
    const log = workLogger();
    const why = request.reason ? ` (${request.reason})` : "";
    try {
      const result = await original.call(this, request);
      log.info(`${action}${why}`);
      return result;
    } catch (err) {
      log.warn(`${action}${why} failed: ${errorMessage(err)}`);
      throw err;
    }
  };
  proto.__heraldModerationLogged = true;
}
