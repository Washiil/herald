import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { formatResult, runCode } from "../../runtime/sandbox.ts";
import { unescapeFenceTags } from "../../util/fence.ts";
import type { ToolDef } from "../types.ts";
import { recordCode } from "./record.ts";

export const runCodeTool: ToolDef = {
  create: (deps) =>
    betaZodTool({
      name: "run_code",
      description:
        "Run a JavaScript snippet once, right now, as the body of an async function with `ctx` and `discord` in scope. Returns the snippet's return value and console output, or the error it threw.",
      inputSchema: z.object({
        description: z.string().describe("A few words on what this snippet does, for the log."),
        code: z.string().describe("The body of an async function. Use `return` to report results."),
      }),
      run: async ({ description, code: given }) => {
        const code = unescapeFenceTags(given);
        recordCode(deps.store, deps.commandId, { tool: "run_code", description, code });
        const result = await runCode(code, { ctx: deps.ctx });
        return formatResult(result);
      },
    }),
};
