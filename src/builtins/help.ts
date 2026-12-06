import type { Builtin } from "./types.ts";

const HELP = `**Herald** obeys plain-English decrees from the monarch and the court.

**Giving decrees**
- In a server: \`@herald <decree>\`. You'll see ⏳, then ✅ when it's done or ❌ if it failed (I'll DM you why).
- In a DM with me: just type the decree, no @ needed. I act on the server and reply here only if something fails.
- Orders are saved decrees anyone in the court can cast by name, like \`@herald summary\` or \`@herald summary 6 hours\`. The monarch makes them in plain English: "@herald make an order called summary that summarizes the last 3 hours".
- Courtiers may give decrees too, but only mild ones: posting, replying, reacting, reading, summarizing, nicknames, timeouts and voice (mute, deafen, move). Kicking, banning, deleting, roles, the server itself, Herald's own name and anything aimed at the monarch stay with the monarch.

**Built-in commands** (no AI; in a server they're answered by DM)
- \`help\`: this message (also \`commands\` or \`?\`)
- \`tasks\`: list active tasks
- \`stop <task id>\`: cancel a task (courtiers: only their own) · \`stop all\` 👑
- \`blocked\`: list blocked channels, which Herald ignores and stays out of · \`block #channel\` 👑 · \`unblock #channel\` 👑
- \`court\`: list the courtiers · \`add <name> to the court\` 👑 · \`remove <name> from the court\` 👑
- \`orders\`: list saved orders · \`forget order <name>\` 👑
- \`code [decree #]\` 👑: show the code a decree ran (default: the latest)
- \`history\` 👑: the last 10 decrees
- \`cost\` 👑: estimated Claude spend

👑 = monarch only. Anything else is a decree.`;

export const helpBuiltins: Builtin[] = [{ pattern: /^(help|commands|\?)$/i, run: () => HELP }];
