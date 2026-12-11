import { relTime } from "../discord/messages.ts";
import { type Builtin, MEMBER, memberId } from "./types.ts";

export const statusBuiltins: Builtin[] = [
  {
    usage: "status [@member]",
    about: "the statuses on you in this server, or on someone (a mention, an id, @name, or their exact name)",
    // Only a bare `status`, or one naming someone (MEMBER), so "status report on the server" still goes to Claude.
    pattern: new RegExp(`^status(?:\\s+${MEMBER})?$`, "i"),
    run: async (m, env) => {
      const { statuses, requester, guildId } = env;
      // Whom first: a word that's nobody's name is a decree ("status report"), with a server or without one.
      const userId = m[1] === undefined ? requester.id : await memberId(m[1], env);
      if (typeof userId !== "string") return userId?.reply ?? null;
      if (!guildId) return "Statuses belong to a server, and there's none to look in.";
      const yours = userId === requester.id;
      const list = statuses.list(guildId, userId);
      if (!list.length) return `${yours ? "You have" : `<@${userId}> has`} no statuses here.`;
      const lines = list.map(
        (s) => `\`${s.name}\` · since ${relTime(s.since)} · ${s.until === null ? "until cleared" : `ends ${relTime(s.until)}`}`,
      );
      return [`**${yours ? "Your statuses" : `Statuses of <@${userId}>`} here**`, ...lines].join("\n");
    },
  },
];
