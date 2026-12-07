import { resolveMember } from "../discord/members.ts";
import type { Builtin, BuiltinEnv } from "./types.ts";

/** A courtier to remove: by their name in the court list, else by member lookup. */
async function findCourtier(query: string, env: BuiltinEnv): Promise<{ id: string; name: string } | string> {
  const byName = env.store.courtiers().filter((r) => r.name.toLowerCase() === query.toLowerCase());
  if (byName.length === 1) return { id: byName[0]!.user_id, name: byName[0]!.name };
  const target = await resolveMember(query, env.findMember);
  if (typeof target === "string") return target;
  return { id: target.id, name: target.displayName };
}

export const courtBuiltins: Builtin[] = [
  {
    words: ["court", "the"],
    usage: "court",
    about: "list the courtiers",
    pattern: /^(the\s+)?court$/i,
    run: (_, { store }) => {
      const list = store.courtiers();
      return list.length ? `**The court**\n${list.map((r) => `<@${r.user_id}> (${r.name})`).join("\n")}` : "The court is empty.";
    },
  },
  {
    words: ["add"],
    usage: "add <name> to the court",
    about: "appoint a courtier",
    pattern: /^add\s+(.+?)\s+(?:to|into)\s+(?:the\s+)?court$/i,
    monarchOnly: true,
    run: async (m, env) => {
      const target = await resolveMember(m[1]!, env.findMember);
      if (typeof target === "string") return target;
      if (target.user.bot) return "Bots cannot join the court.";
      if (target.id === env.requester.id) return "You are the monarch; the court serves you.";
      const already = env.store.isCourtier(target.id);
      env.store.addCourtier(target.id, target.displayName);
      return already ? `${target.displayName} is already in the court.` : `${target.displayName} (<@${target.id}>) joins the court.`;
    },
  },
  {
    words: ["remove"],
    usage: "remove <name> from the court",
    about: "dismiss a courtier",
    pattern: /^remove\s+(.+?)\s+from\s+(?:the\s+)?court$/i,
    monarchOnly: true,
    run: async (m, env) => {
      const courtier = await findCourtier(m[1]!.trim().replace(/^@/, ""), env);
      if (typeof courtier === "string") return courtier;
      if (!env.store.removeCourtier(courtier.id)) return `${courtier.name} isn't in the court.`;
      const cancelled = env.tasks.cancelOwnedBy(courtier.id);
      return `${courtier.name} has been removed from the court.${cancelled ? ` Cancelled ${cancelled} of their task(s).` : ""}`;
    },
  },
];
