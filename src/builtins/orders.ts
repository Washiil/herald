import type { OrderRow } from "../db/index.ts";
import { forgetOrder } from "../orders/index.ts";
import type { Builtin } from "./types.ts";

/** An order's name as typed, optionally in backticks or quotes: captured without them. */
const NAME = "[`'\"]?([\\w-]+)[`'\"]?";

export const orderBuiltins: Builtin[] = [
  {
    words: ["orders"],
    usage: "`orders`: list saved orders, who made them and how often they're cast",
    pattern: /^orders$/i,
    run: (_, { store }) => {
      const list = store.orders();
      if (!list.length)
        return 'No orders yet. Anyone in the court can make one: "make an order called roll-call that pings everyone online".';
      const line = (o: OrderRow) =>
        [
          `\`${o.name}\` ${o.description}`,
          ...(o.owner_id ? [`by <@${o.owner_id}>`] : []),
          o.last_used_at ? `cast ${o.uses}×, last <t:${Math.floor(o.last_used_at / 1000)}:R>` : "never cast",
        ].join(" · ");
      const mostUsed = [...list].sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name));
      return `**Orders** (most cast first)\n${mostUsed.map(line).join("\n")}`;
    },
  },
  {
    words: ["forget", "delete", "remove"],
    usage: "`forget order <name>` (or `remove the <name> order`): delete an order (courtiers: only their own)",
    // "forget order joke", "delete the order called joke", "remove the joke order." ("delete this order" goes to Claude.)
    pattern: new RegExp(
      `^(?:forget|delete|remove)\\s+(?:the\\s+)?(?:order\\s+(?:called\\s+|named\\s+)?${NAME}|(?!(?:the|this|that|my|an?)\\s)${NAME}\\s+order)[.!]*$`,
      "i",
    ),
    run: (m, { store, requester }) => forgetOrder(store, m[1] ?? m[2]!, requester),
  },
];
