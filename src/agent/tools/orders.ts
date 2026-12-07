import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { ownerIdOf } from "../../court/index.ts";
import { commandCode, formatCode } from "../../db/index.ts";
import { forgetOrder, invalidOrderName, orderRefusal } from "../../orders/index.ts";
import { compile } from "../../runtime/sandbox.ts";
import { errorMessage } from "../../util/errors.ts";
import type { ToolDef } from "../types.ts";
import { recordCode } from "./record.ts";

/** Why `code` can't be compiled (a blocked pattern or a syntax error), or null if it can. */
function compileError(code: string): string | null {
  try {
    compile(code);
    return null;
  } catch (err) {
    return errorMessage(err);
  }
}

export const saveOrderTool: ToolDef = {
  create: ({ store, commandId, requester }) =>
    betaZodTool({
      name: "save_order",
      description:
        "Save (or replace) a reusable order that anyone in the court can cast by name. `code` is the body of an async function with `ctx` and `discord` in scope, run at cast time; ctx.args holds the words after the name. A courtier may replace only their own orders.",
      inputSchema: z.object({
        name: z.string().describe("One lowercase word (dashes allowed), e.g. 'summary'."),
        description: z
          .string()
          .describe("What it does and its arguments, shown in the orders list, e.g. 'Summarize the last N hours (default 3)'."),
        code: z.string(),
      }),
      run: async ({ name, description, code }) => {
        const lower = name.trim().toLowerCase();
        const problem = invalidOrderName(lower);
        if (problem) return `Not saved: ${problem}`;
        const refused = orderRefusal(store.getOrder(lower), requester);
        if (refused) return `Not saved: ${refused}`;
        const error = compileError(code);
        if (error !== null) return `Not saved: ${error}`;
        recordCode(store, commandId, { tool: "save_order", description: `${lower}: ${description}`, code });
        const replaced = store.saveOrder({ name: lower, description, code, ownerId: ownerIdOf(requester) });
        return `Order "${lower}" ${replaced ? "replaced" : "saved"}. Cast it with "@herald ${lower}".`;
      },
    }),
};

export const deleteOrderTool: ToolDef = {
  create: ({ store, requester }) =>
    betaZodTool({
      name: "delete_order",
      description: "Delete a saved order by name (see Saved orders in the context). A courtier may delete only their own orders.",
      inputSchema: z.object({ name: z.string() }),
      run: async ({ name }) => forgetOrder(store, name.trim(), requester),
    }),
};

export const readDecreeCodeTool: ToolDef = {
  monarchOnly: true,
  create: ({ store }) =>
    betaZodTool({
      name: "read_decree_code",
      description: "Monarch only: read the code a previous decree ran (by its # number), e.g. to save it as an order.",
      inputSchema: z.object({ id: z.number().int() }),
      run: async ({ id }) => {
        const row = store.getCommand(id);
        if (!row) return `No decree #${id}.`;
        const snippets = commandCode(row);
        if (!snippets.length) return `Decree #${id} ("${row.text}") ran no code.`;
        return `Decree #${id}: "${row.text}"\n\n${formatCode(snippets)}`;
      },
    }),
};
