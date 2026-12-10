import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { commandCode } from "../../db/index.ts";
import { quoted, quotedDecreeCode } from "../context.ts";
import type { ToolDef } from "../types.ts";

/** The code an earlier decree ran, quoted as the context quotes a follow-up's: its text inert (left out if declined), its code fenced. */
export const readDecreeCodeTool: ToolDef = {
  monarchOnly: true,
  create: ({ store }) =>
    betaZodTool({
      name: "read_decree_code",
      description: "Monarch only: read the code a previous decree ran (by its # number).",
      inputSchema: z.object({ id: z.number().int() }),
      run: async ({ id }) => {
        const row = store.getCommand(id);
        if (!row) return `No decree #${id}.`;
        const snippets = commandCode(row);
        if (!snippets.length) return `Decree #${id} ${quoted(row)} ran no code.`;
        return `Decree #${id}: ${quoted(row)}\n\n${quotedDecreeCode(id, snippets)}`;
      },
    }),
};
