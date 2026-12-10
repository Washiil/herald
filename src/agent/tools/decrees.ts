import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { commandCode, formatCode } from "../../db/index.ts";
import type { ToolDef } from "../types.ts";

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
