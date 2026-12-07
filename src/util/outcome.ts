/** How a decree, order cast or other piece of work ended: whether it worked, and what to log or report. */
export interface Outcome {
  ok: boolean;
  text: string;
}
