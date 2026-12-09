import { expect, test } from "bun:test";
import type { CommandRow, InboundRow, OutboundDmRow } from "../db/index.ts";
import { evenPage } from "./history.ts";

const at = <T>(...times: number[]) => times.map((t, i) => ({ id: i + 1, at: t }) as T);
const times = (p: ReturnType<typeof evenPage>) => [p.lists.messages, p.lists.decrees, p.lists.dms].map((l) => l.map((x) => x.at));

test("a page ends where every full list still reaches, and says where the next starts", () => {
  // Two a page: the messages reach back to 200, the decrees (also full) to 50; the decree at 50 might have older messages.
  const page = evenPage({ messages: at<InboundRow>(300, 200), decrees: at<CommandRow>(250, 201, 50), dms: [] }, 2);
  expect(times(page)).toEqual([[300, 200], [250, 201], []]);
  expect(page.older).toBe(200);
  // Only the DMs full, back to 250: older messages might have had replies that aren't shown.
  const dms = evenPage({ messages: at<InboundRow>(300, 100), decrees: [], dms: at<OutboundDmRow>(400, 250) }, 2);
  expect([times(dms), dms.older]).toEqual([[[300], [], [400, 250]], 250]);
});

test("when no list is full, it's all there is", () => {
  const page = evenPage({ messages: at<InboundRow>(300), decrees: at<CommandRow>(50), dms: [] }, 2);
  expect([times(page), page.older]).toEqual([[[300], [50], []], null]);
});
