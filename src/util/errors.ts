import { DiscordAPIError, HTTPError } from "discord.js";
import { show } from "./text.ts";

export interface ErrorInfo {
  name: string;
  message: string;
  stack?: string;
}

/** A webhook's or interaction's route, up to its id. */
const TOKENED_ROUTE = /^\/(webhooks|interactions)\/\d+/;

/**
 * A Discord API route as Herald names it (a refusal, a failed call): a webhook's or interaction's cut after its id, as
 * what follows is its token, and these reach Claude, the logs and failure DMs.
 */
export function shownRoute(route: string): string {
  return route.match(TOKENED_ROUTE)?.[0] ?? route;
}

/** The call a Discord API error came from ("POST /channels/1/messages"), so a failure with no frame in the code still says which. */
function discordCall(err: Error): string | undefined {
  if (!(err instanceof DiscordAPIError || err instanceof HTTPError)) return undefined;
  const path = URL.parse(String(err.url))?.pathname.replace(/^\/api(\/v\d+)?/, "");
  return path === undefined ? undefined : `${String(err.method)} ${shownRoute(path)}`;
}

/** What describing something thrown says when describing it throws too. */
const UNDESCRIBABLE = "(a value that threw while being described)";

/**
 * Normalizes anything thrown into a name, message (with any error code, and the call a Discord API error came from) and
 * the stack frames `frames` keeps (none by default: a stack names Herald's install), all plain strings: nothing of the
 * value is kept, so nothing of it can run later, wherever the description is shown. Reading and converting its
 * properties runs its getters and hooks, so for something generated code threw, call it as that code's owner (see
 * TaskManager's guard). A stack that isn't a string is left out. If describing it throws too, it says so instead.
 */
export function describeError(err: unknown, frames: (stack: string) => string | undefined = () => undefined): ErrorInfo {
  try {
    if (!(err instanceof Error)) return { name: "Thrown", message: show(err) };
    const stack: unknown = err.stack;
    const code: unknown = "code" in err ? err.code : undefined;
    const notes = [code === undefined ? undefined : `code ${String(code)}`, discordCall(err)].filter((n) => n !== undefined);
    const kept = typeof stack === "string" ? frames(stack) : undefined;
    return {
      name: String(err.name),
      message: String(err.message) + (notes.length ? ` (${notes.join("; ")})` : ""),
      ...(kept && { stack: kept }),
    };
  } catch {
    return { name: "Thrown", message: UNDESCRIBABLE };
  }
}

/** "Name: message" for an ErrorInfo. */
export function errorLine(e: ErrorInfo): string {
  return `${e.name}: ${e.message}`;
}

/** "Name: message" for anything thrown. */
export function formatError(err: unknown): string {
  return errorLine(describeError(err));
}

/** Just the message of anything thrown, always a string. If reading it throws too, it says so instead. */
export function errorMessage(err: unknown): string {
  try {
    return String(err instanceof Error ? err.message : err);
  } catch {
    return UNDESCRIBABLE;
  }
}
