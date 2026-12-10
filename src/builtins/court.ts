import { appointCourtier, dismissCourtier } from "../court/index.ts";
import { resolveMember } from "../discord/members.ts";
import { userIdFrom } from "../util/snowflake.ts";
import type { Builtin, BuiltinEnv } from "./types.ts";

/**
 * A courtier to remove: by mention or id if that's someone in the court (who may have left the server), else by their
 * name in the court list, else by member lookup.
 */
async function findCourtier(query: string, env: BuiltinEnv): Promise<{ id: string; name: string } | string> {
  const id = userIdFrom(query);
  const listed = id ? env.store.getCourtier(id) : null;
  if (listed) return { id: listed.user_id, name: listed.name };
  const byName = env.store.courtiers().filter((r) => r.name.toLowerCase() === query.toLowerCase());
  if (byName.length === 1) return { id: byName[0]!.user_id, name: byName[0]!.name };
  const target = await resolveMember(query, env.findMember);
  if (typeof target === "string") return target;
  return { id: target.id, name: target.displayName };
}

export const courtBuiltins: Builtin[] = [
  {
    usage: "court",
    about: "list the courtiers",
    pattern: /^(the\s+)?court$/i,
    run: (_, { store }) => {
      const list = store.courtiers();
      return list.length ? `**The court**\n${list.map((r) => `<@${r.user_id}> (${r.name})`).join("\n")}` : "The court is empty.";
    },
  },
  {
    usage: "add <name> to the court",
    about: "appoint a courtier",
    pattern: /^add\s+(.+?)\s+(?:to|into)\s+(?:the\s+)?court$/i,
    monarchOnly: true,
    run: async (m, env) => {
      const target = await resolveMember(m[1]!, env.findMember);
      if (typeof target === "string") return target;
      const appointed = appointCourtier(env.store, env.monarchId, { id: target.id, name: target.displayName, bot: target.user.bot });
      if (typeof appointed === "string") return appointed;
      return appointed.changed
        ? `${target.displayName} (<@${target.id}>) joins the court.`
        : `${target.displayName} is already in the court.`;
    },
  },
  {
    usage: "remove <name> from the court",
    about: "dismiss a courtier",
    pattern: /^remove\s+(.+?)\s+from\s+(?:the\s+)?court$/i,
    monarchOnly: true,
    run: async (m, env) => {
      const courtier = await findCourtier(m[1]!.trim().replace(/^@/, ""), env);
      if (typeof courtier === "string") return courtier;
      const cancelled = dismissCourtier(env, courtier.id);
      if (cancelled === null) return `${courtier.name} isn't in the court.`;
      return `${courtier.name} has been removed from the court.${cancelled ? ` Cancelled ${cancelled} of their task(s).` : ""}`;
    },
  },
];
