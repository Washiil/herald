import { appointCourtier, type CourtPerson, courtNews, dismissCourtier, grantedTo } from "../court/index.ts";
import type { CourtierRow } from "../db/index.ts";
import { resolveMember } from "../discord/members.ts";
import { userIdFrom } from "../util/snowflake.ts";
import type { Builtin, BuiltinEnv } from "./types.ts";

/**
 * A courtier to remove: by mention or id if that's someone in the court (who may have left the server), else by their
 * name in the court list, else by member lookup.
 */
async function findCourtier(query: string, env: BuiltinEnv): Promise<CourtPerson | string> {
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
    about: "list the courtiers, and the powers the monarch granted each",
    pattern: /^(the\s+)?court$/i,
    run: (_, { store }) => {
      const list = store.courtiers();
      if (!list.length) return "The court is empty.";
      const line = (r: CourtierRow) => {
        const powers = grantedTo(store, r.user_id).map((power) => power.label);
        return `<@${r.user_id}> (${r.name})${powers.length ? `: ${powers.join(", ")}` : ""}`;
      };
      return `**The court**\n${list.map(line).join("\n")}`;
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
      const person = { id: target.id, name: target.displayName };
      const appointed = appointCourtier(env.store, env.monarchId, { ...person, bot: target.user.bot });
      if (typeof appointed === "string") return appointed;
      return appointed.changed ? courtNews.appointed(person) : courtNews.already(person, appointed.renamedFrom);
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
      return cancelled === null ? courtNews.notIn(courtier) : courtNews.dismissed(courtier, cancelled);
    },
  },
];
