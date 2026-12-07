import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { isMonarch } from "../../court/index.ts";
import { commandCode, formatCode } from "../../db/index.ts";
import { invalidOrderName } from "../../orders/index.ts";
import { compile } from "../../runtime/sandbox.ts";
import { errorMessage } from "../../util/errors.ts";
import type { ToolDef } from "../types.ts";
import { recordCode } from "./record.ts";

/** Why `code` can't be compiled, or null if it parses. */
function parseError(code: string): string | null {
  try {
    compile(code);
    return null;
  } catch (err) {
    return errorMessage(err);
  }
}

export const saveOrderTool: ToolDef = {
  monarchOnly: true,
  create: ({ store, commandId, requester }) =>
    betaZodTool({
      name: "save_order",
      description:
        "Monarch only: save (or replace) a reusable order that anyone in the court can cast by name. `code` is the body of an async function with `ctx` and `discord` in scope, run at cast time; ctx.args holds the words after the name.",
      inputSchema: z.object({
        name: z.string().describe("One lowercase word (dashes allowed), e.g. 'summary'."),
        description: z
          .string()
          .describe("What it does and its arguments, shown in the orders list, e.g. 'Summarize the last N hours (default 3)'."),
        code: z.string(),
      }),
      run: async ({ name, description, code }) => {
        if (!isMonarch(requester)) return "Refused: only the monarch may save orders.";
        const lower = name.trim().toLowerCase();
        const problem = invalidOrderName(lower);
        if (problem) return `Not saved: ${problem}`;
        const syntax = parseError(code);
        if (syntax !== null) return `Not saved: the code doesn't parse: ${syntax}`;
        recordCode(store, commandId, { tool: "save_order", description: `${lower}: ${description}`, code });
        const replaced = store.saveOrder({ name: lower, description, code });
        return `Order "${lower}" ${replaced ? "replaced" : "saved"}. Cast it with "@herald ${lower}".`;
      },
    }),
};

export const readDecreeCodeTool: ToolDef = {
  monarchOnly: true,
  create: ({ store, requester }) =>
    betaZodTool({
      name: "read_decree_code",
      description: "Monarch only: read the code a previous decree ran (by its # number), e.g. to save it as an order.",
      inputSchema: z.object({ id: z.number().int() }),
      run: async ({ id }) => {
        if (!isMonarch(requester)) return "Refused: only the monarch may read past decrees.";
        const row = store.getCommand(id);
        if (!row) return `No decree #${id}.`;
        const snippets = commandCode(row);
        if (!snippets.length) return `Decree #${id} ("${row.text}") ran no code.`;
        return `Decree #${id}: "${row.text}"\n\n${formatCode(snippets)}`;
      },
    }),
};
