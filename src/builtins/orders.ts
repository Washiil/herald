import { forgetOrder } from "../orders/index.ts";
import type { Builtin } from "./types.ts";

/** An order's name as typed, optionally in backticks or quotes: captured without them. */
const NAME = "[`'\"]?([\\w-]+)[`'\"]?";

export const orderBuiltins: Builtin[] = [
  {
    words: ["orders"],
    usage: "`orders`: list saved orders and who made them",
    pattern: /^orders$/i,
    run: (_, { store }) => {
      const list = store.orders();
      if (!list.length)
        return 'No orders yet. Anyone in the court can make one: "make an order called roll-call that pings everyone online".';
      const by = (ownerId: string | null) => (ownerId ? ` · by <@${ownerId}>` : "");
      return `**Orders**\n${list.map((o) => `\`${o.name}\` ${o.description}${by(o.owner_id)}${o.uses ? ` · cast ${o.uses}×` : ""}`).join("\n")}`;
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
