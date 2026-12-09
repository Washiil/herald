/**
 * How a decree, order cast or other piece of work ended: it worked, it failed, or it was declined by rule (courtier
 * limits, blocked channels or code, the monarch's own rules, or something Claude won't do).
 */
export type EndStatus = "ok" | "error" | "declined";

/** The mark of each way work can end: the reaction on a decree's message, and its icon in reports and history. */
export const END_ICON: Record<EndStatus, string> = { ok: "✅", error: "❌", declined: "🚫" };

/** How a piece of work ended, and what to log or report. */
export interface Outcome {
  status: EndStatus;
  text: string;
}

/** How the outcome of a decree Claude's safety classifiers declined starts. */
const DECLINED = "The herald declines this decree";

/** The outcome text of a decree declined in `category` ("bio", "cyber", ...). */
export function declinedText(category: string | null | undefined): string {
  return `${DECLINED} (${category ?? "policy"}).`;
}

/** Whether a decree with this outcome text was declined by Claude's safety classifiers. */
export function isDeclined(outcome: string | null | undefined): boolean {
  return outcome?.startsWith(DECLINED) ?? false;
}
