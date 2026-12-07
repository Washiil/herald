import type { Builtin } from "./types.ts";

export const orderBuiltins: Builtin[] = [
  {
    words: ["orders"],
    usage: "`orders`: list saved orders",
    pattern: /^orders$/i,
    run: (_, { store }) => {
      const list = store.orders();
      if (!list.length) return 'No orders yet. The monarch can make one: "make an order called summary that summarizes the last 3 hours".';
      return `**Orders**\n${list.map((o) => `\`${o.name}\` ${o.description}${o.uses ? ` · cast ${o.uses}×` : ""}`).join("\n")}`;
    },
  },
  {
    words: ["forget", "delete", "remove"],
    usage: "`forget order <name>`: delete an order",
    pattern: /^(?:forget|delete|remove)\s+(?:the\s+)?order\s+(\S+)$/i,
    monarchOnly: true,
    run: (m, { store }) => {
      const name = m[1]!.toLowerCase();
      return store.deleteOrder(name) ? `Order \`${name}\` forgotten.` : `No order called \`${name}\`.`;
    },
  },
];
