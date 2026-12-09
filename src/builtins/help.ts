import type { Builtin } from "./types.ts";

const INTRO = `**Herald** carries out plain-English decrees.

**Decrees**
In a server: \`@herald <decree>\`. In a DM: just type it.
⏳ working · ✅ done · ❌ failed · 🚫 declined (I'll DM you why)
Courtiers may give only mild decrees: posting (as Herald or a persona), reading, reacting, buttons and polls, nicknames, timeouts and voice.

**Orders**
Saved decrees anyone in the court can cast by name, like \`@herald summary 6 hours\`.
To make one: \`@herald make an order called roll-call that pings everyone online\``;

/** A built-in's line in the help text: how to type it, what it does, and 👑 if it's the monarch's alone. */
const line = (b: Builtin) => `\`${b.usage}\` — ${b.about}${b.monarchOnly ? " 👑" : ""}`;

/** The help text: the intro, then one line per built-in from the registry. */
export function helpText(builtins: Builtin[]): string {
  return `${INTRO}\n\n**Commands** (answered instantly; by DM in a server)\n${builtins.map(line).join("\n")}\n\n👑 monarch only`;
}

/** The `help` built-in, listing every built-in `all()` returns (itself included). */
export function helpBuiltin(all: () => Builtin[]): Builtin {
  return {
    words: ["help", "commands"],
    usage: "help",
    about: "this message",
    pattern: /^(help|commands|\?)$/i,
    run: () => helpText(all()),
  };
}
