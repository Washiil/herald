import type { Message } from "discord.js";

/** How a server decree's failure report starts, so a reply to the report can find the decree again. */
const REPORT_HEAD = /^❌ #(\d+) failed:/;

/** The DM sent when a decree given in a server fails; inside a DM, the reason alone is enough. */
export function failureReport(commandId: number, message: Message, command: string, reason: string): string {
  if (!message.inGuild()) return `❌ ${reason}`;
  return `❌ #${commandId} failed: ${message.url}\n> ${command.slice(0, 300)}\n${reason}`;
}

/** The decree a failure report is about, or null if `text` isn't one. */
export function reportedCommandId(text: string): number | null {
  const head = text.match(REPORT_HEAD);
  return head ? Number(head[1]) : null;
}
