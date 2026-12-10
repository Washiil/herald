import { relTime } from "../discord/messages.ts";
import { ID_DIGITS } from "../util/snowflake.ts";
import type { Builtin } from "./types.ts";

export const statusBuiltins: Builtin[] = [
  {
    usage: "status [@member]",
    about: "the statuses on you in this server, or on someone",
    // Only a bare `status`, or one with a mention or an id, so "status report on the server" still goes to Claude.
    pattern: new RegExp(String.raw`^status(?:\s+(?:<@!?(${ID_DIGITS})>|(${ID_DIGITS})))?$`, "i"),
    run: (m, { statuses, requester, guildId }) => {
      if (!guildId) return "Statuses belong to a server, and there's none to look in.";
      const userId = m[1] ?? m[2] ?? requester.id;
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
