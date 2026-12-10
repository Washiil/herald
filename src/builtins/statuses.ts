import { ID_DIGITS } from "../util/snowflake.ts";
import type { Builtin } from "./types.ts";

/** A Discord timestamp that reads "in 3 minutes" (or says it can't be read, for a stored time that isn't a date). */
const when = (ms: number) => (Number.isFinite(new Date(ms).getTime()) ? `<t:${Math.floor(ms / 1000)}:R>` : "at a time that can't be read");

export const statusBuiltins: Builtin[] = [
  {
    usage: "status [@member]",
    about: "the statuses on you in this server, or on someone",
    // Only a bare `status`, or one with a mention or an id, so "status report on the server" still goes to Claude.
    pattern: new RegExp(String.raw`^status(?:\s+(?:<@!?(${ID_DIGITS})>|(${ID_DIGITS})))?$`, "i"),
    run: (m, { statuses, requester, guildId }) => {
      if (!guildId) return "Statuses belong to a server, and there's none to look in.";
      const userId = m[1] ?? m[2] ?? requester.id;
      const list = statuses.list(guildId, userId);
      if (!list.length) return `${userId === requester.id ? "You have" : `<@${userId}> has`} no statuses here.`;
      const lines = list.map(
        (s) => `\`${s.name}\` · since ${when(s.since)} · ${s.until === null ? "until cleared" : `ends ${when(s.until)}`}`,
      );
      return [`**Statuses of <@${userId}>**`, ...lines].join("\n");
    },
  },
];
