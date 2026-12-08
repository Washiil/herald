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

/**
 * Appoints a courtier (or renames one already in the court): bots and the monarch can't be. Returns why
 * not, or whether they're new to the court.
 */
export function appointCourtier(
  store: BuiltinEnv["store"],
  monarchId: string,
  user: { id: string; name: string; bot: boolean },
): { changed: boolean } | string {
  if (user.bot) return "Bots cannot join the court.";
  if (user.id === monarchId) return "You are the monarch; the court serves you.";
  const already = store.isCourtier(user.id);
  store.addCourtier(user.id, user.name);
  return { changed: !already };
}

/** Dismisses a courtier and cancels their tasks. Returns how many tasks were cancelled, or null if they weren't in the court. */
export function dismissCourtier({ store, tasks }: Pick<BuiltinEnv, "store" | "tasks">, userId: string): number | null {
  if (!store.removeCourtier(userId)) return null;
  return tasks.cancelOwnedBy(userId);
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
      // Only the monarch may run this, so the requester is the monarch.
      const appointed = appointCourtier(env.store, env.requester.id, { id: target.id, name: target.displayName, bot: target.user.bot });
      if (typeof appointed === "string") return appointed;
      return appointed.changed
        ? `${target.displayName} (<@${target.id}>) joins the court.`
        : `${target.displayName} is already in the court.`;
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
      const cancelled = dismissCourtier(env, courtier.id);
      if (cancelled === null) return `${courtier.name} isn't in the court.`;
      return `${courtier.name} has been removed from the court.${cancelled ? ` Cancelled ${cancelled} of their task(s).` : ""}`;
    },
  },
];
