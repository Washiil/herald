import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { isMonarch } from "../../court/index.ts";
import type { ToolDef } from "../types.ts";

export const manageCourtTool: ToolDef = {
  monarchOnly: true,
  create: ({ store, tasks, requester }) =>
    betaZodTool({
      name: "manage_court",
      description:
        "Monarch only: add a member to the court (they may then give limited, non-destructive decrees) or remove them. Look up the user id first. Removing a courtier also cancels their tasks.",
      inputSchema: z.object({
        action: z.enum(["add", "remove"]),
        user_id: z.string(),
        name: z.string().describe("Their display name, for the court list."),
      }),
      run: async ({ action, user_id, name }) => {
        if (!isMonarch(requester)) return "Refused: only the monarch may change the court.";
        if (user_id === requester.id) return "The monarch cannot be a courtier.";
        if (action === "add") {
          store.addCourtier(user_id, name);
          return `${name} (${user_id}) is now in the court.`;
        }
        if (!store.removeCourtier(user_id)) return `${name} was not in the court.`;
        return `${name} removed from the court; cancelled ${tasks.cancelOwnedBy(user_id)} of their task(s).`;
      },
    }),
};
