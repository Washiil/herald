import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { appointCourtier, dismissCourtier } from "../../court/index.ts";
import { userIdFrom } from "../../util/snowflake.ts";
import type { ToolDef } from "../types.ts";

/** Appoints or dismisses a courtier through court/roster.ts, as the `add`/`remove … court` built-ins and the panel do. */
export const manageCourtTool: ToolDef = {
  monarchOnly: true,
  create: ({ store, tasks, monarchId, ctx }) => {
    // Taken now, before any of the decree's code has run and could swap ctx.client: only to tell a bot from a person.
    const users = ctx.client?.users;
    return betaZodTool({
      name: "manage_court",
      description:
        "Monarch only: add a member to the court (they may then give limited, non-destructive decrees) or remove them. Look up the user id first. Removing a courtier also cancels their tasks.",
      inputSchema: z.object({
        action: z.enum(["add", "remove"]),
        user_id: z.string(),
        name: z.string().describe("Their display name, for the court list."),
      }),
      run: async ({ action, user_id, name }) => {
        const id = userIdFrom(user_id.trim()) ?? user_id;
        if (action === "add") {
          const appointed = appointCourtier(store, monarchId, { id, name, bot: users?.cache.get(id)?.bot ?? false });
          if (typeof appointed === "string") return `Not added: ${appointed}`;
          return appointed.changed
            ? `${name} (${id}) is now in the court.`
            : `${name} (${id}) was already in the court (now listed as ${name}).`;
        }
        const cancelled = dismissCourtier({ store, tasks }, id);
        if (cancelled === null) return `${name} was not in the court.`;
        return `${name} removed from the court; cancelled ${cancelled} of their task(s).`;
      },
    });
  },
};
