import type { Builtin } from "./types.ts";

const INTRO = `**Herald** obeys plain-English decrees from the monarch and the court.

**Giving decrees**
- In a server: \`@herald <decree>\`. You'll see ⏳, then ✅ when it's done or ❌ if it failed (I'll DM you why).
- In a DM with me: just type the decree, no @ needed. I act on the server and reply here only if something fails.
- Orders are saved decrees anyone in the court can cast by name, like \`@herald summary\` or \`@herald summary 6 hours\`. Anyone in the court can make one in plain English ("@herald make an order called roll-call that pings everyone online"); courtiers can change or delete only their own, and a courtier's order is held to courtier limits whoever casts it.
- Courtiers may give decrees too, but only mild ones: posting, replying, reacting, reading, summarizing, nicknames, timeouts and voice (mute, deafen, move). Kicking, banning, deleting, roles, the server itself, Herald's own name and anything aimed at the monarch stay with the monarch.`;

/** The help text: the intro, then one line per built-in from the registry. */
export function helpText(builtins: Builtin[]): string {
  const lines = builtins.map((b) => `- ${b.usage}${b.monarchOnly ? " 👑" : ""}`);
  return `${INTRO}\n\n**Built-in commands** (no AI; in a server they're answered by DM)\n${lines.join("\n")}\n\n👑 = monarch only. Anything else is a decree.`;
}

/** The `help` built-in, listing every built-in `all()` returns (itself included). */
export function helpBuiltin(all: () => Builtin[]): Builtin {
  return {
    words: ["help", "commands"],
    usage: "`help`: this message (also `commands` or `?`)",
    pattern: /^(help|commands|\?)$/i,
    run: () => helpText(all()),
  };
}
