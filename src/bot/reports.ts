import type { Message } from "discord.js";
import type { EndStatus } from "../util/outcome.ts";

/** A way a decree can end other than done. */
type Undone = Exclude<EndStatus, "ok">;

/** How a private report on each way a decree can end undone starts. */
const HEAD: Record<Undone, { icon: string; verb: string }> = {
  error: { icon: "❌", verb: "failed" },
  declined: { icon: "🚫", verb: "declined" },
};

/** How a server decree's report starts, failed or declined, so a reply to the report can find the decree again. */
const REPORT_HEAD = /^(?:❌ #(\d+) failed|🚫 #(\d+) declined):/;

/** The DM sent when a decree given in a server failed or was declined; inside a DM, the reason alone is enough. */
export function privateReport(commandId: number, message: Message, command: string, status: Undone, reason: string): string {
  const { icon, verb } = HEAD[status];
  if (!message.inGuild()) return `${icon} ${reason}`;
  return `${icon} #${commandId} ${verb}: ${message.url}\n> ${command.slice(0, 300)}\n${reason}`;
}

/** The decree a failure or decline report is about, or null if `text` isn't one. */
export function reportedCommandId(text: string): number | null {
  const head = text.match(REPORT_HEAD);
  return head ? Number(head[1] ?? head[2]) : null;
}
