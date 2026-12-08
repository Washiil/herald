import { formatUsd } from "../ai/index.ts";
import type { Store } from "../db/index.ts";
import { DAY_MS } from "../util/time.ts";
import type { Builtin } from "./types.ts";

const TOP_ITEMS = 5;

function costReport(store: Store, now = new Date()): string {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const line = (label: string, since: number) => {
    const t = store.usageSince(since);
    return `${label}: **${formatUsd(t.cost)}** (${t.calls} calls, ${Math.round(t.input / 1000)}k in / ${Math.round(t.output / 1000)}k out)`;
  };
  const lines = [
    "**Claude spend** (estimated from token counts)",
    line("Today", +midnight),
    line("Last 7 days", +now - 7 * DAY_MS),
    line("All time", 0),
  ];
  const commands = store.topCommands(TOP_ITEMS);
  if (commands.length)
    lines.push("", "**Priciest decrees**", ...commands.map((c) => `#${c.id} ${formatUsd(c.cost)} · ${c.text.slice(0, 60)}`));
  const tasks = store.topTasks(TOP_ITEMS);
  if (tasks.length)
    lines.push(
      "",
      "**Priciest tasks** (their ctx.ai calls)",
      ...tasks.map((t) => `\`${t.id}\` ${formatUsd(t.cost)} over ${t.calls} calls · ${t.description.slice(0, 60)}`),
    );
  return lines.join("\n");
}

export const costBuiltins: Builtin[] = [
  {
    words: ["cost", "costs", "spend"],
    usage: "cost",
    about: "estimated Claude spend",
    pattern: /^(cost|costs|spend)$/i,
    monarchOnly: true,
    run: (_, { store }) => costReport(store),
  },
];
