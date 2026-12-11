import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { appointCourtier, courtNews, dismissCourtier } from "../../court/index.ts";
import { userIdFrom } from "../../util/snowflake.ts";
import type { ToolDef } from "../types.ts";

/** Appoints or dismisses a courtier through court/roster.ts, as the `add`/`remove … court` built-ins and the panel do. */
export const manageCourtTool: ToolDef = {
  monarchOnly: true,
  create: ({ store, tasks, monarchId, ctx }) => {
    // Taken now, before any of the decree's code has run and could swap ctx.client: only to tell a bot from a person.
    const guild = ctx.guild;
    const users = ctx.client?.users;
    return betaZodTool({
      name: "manage_court",
      description:
        "Monarch only: add a member to the court (they may then give decrees held to a courtier's limits, beyond which only the powers the monarch grants them in the admin panel reach) or remove them. It grants no powers. Look up the user id first. Removing a courtier also cancels their tasks and takes their powers.",
      inputSchema: z.object({
        action: z.enum(["add", "remove"]),
        user_id: z.string(),
        name: z.string().describe("Their display name, for the court list."),
      }),
      run: async ({ action, user_id, name }) => {
        const person = { id: userIdFrom(user_id.trim()) ?? user_id, name };
        if (action === "add") {
          if (guild?.members?.fetch && !(await guild.members.fetch({ user: person.id, force: true }).catch(() => null)))
            return "Membership could not be verified.";
          const appointed = appointCourtier(store, monarchId, { ...person, bot: users?.cache.get(person.id)?.bot ?? false });
          if (typeof appointed === "string") return `Not added: ${appointed}`;
          return appointed.changed ? courtNews.appointed(person) : courtNews.already(person, appointed.renamedFrom);
        }
        const cancelled = dismissCourtier({ store, tasks }, person.id);
        return cancelled === null ? courtNews.notIn(person) : courtNews.dismissed(person, cancelled);
      },
    });
  },
};
