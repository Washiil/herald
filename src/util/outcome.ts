/** How a decree, order cast or other piece of work ended: it worked, or it failed. */
export type EndStatus = "ok" | "error";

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
