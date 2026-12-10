import type { Message } from "discord.js";
import { END_ICON, type EndStatus } from "../util/outcome.ts";
import { clip } from "../util/text.ts";

/** A way a decree can end other than ok. */
type Undone = Exclude<EndStatus, "ok">;

/** The verb the private report uses for each way a decree can end other than ok. */
const VERB: Record<Undone, string> = { error: "failed", declined: "declined" };

/** How the private report from a server starts for each way a decree can end other than ok: "❌ #12 failed:". */
const head = (status: Undone, id: string) => `${END_ICON[status]} #${id} ${VERB[status]}:`;

/** Any server report's start, the decree's id captured, so a reply to the report can find the decree again. */
const REPORT_HEAD = new RegExp(`^(?:${(Object.keys(VERB) as Undone[]).map((status) => head(status, "(\\d+)")).join("|")})`);

/**
 * The DM sent when a decree given in a server failed or was declined; inside a DM, the reason alone is enough. The decree
 * is quoted on one line (clip), so no line of a long one reads as part of the reason.
 */
export function privateReport(commandId: number, message: Message, command: string, status: Undone, reason: string): string {
  if (!message.inGuild()) return `${END_ICON[status]} ${reason}`;
  return `${head(status, String(commandId))} ${message.url}\n> ${clip(command, 300)}\n${reason}`;
}

/** The decree a failure or decline report is about, or null if `text` isn't one. */
export function reportedCommandId(text: string): number | null {
  const id = REPORT_HEAD.exec(text)
    ?.slice(1)
    .find((group) => group !== undefined);
  return id === undefined ? null : Number(id);
}
