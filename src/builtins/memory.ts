import type { Requester } from "../court/index.ts";
import type { Store } from "../db/index.ts";
import { forgetNoteFor } from "../runtime/memory.ts";
import { ID_DIGITS } from "../util/snowflake.ts";
import type { Builtin } from "./types.ts";

/** A Discord timestamp that reads "3 days ago" (or says it can't be read, for a stored time that isn't a date). */
const ago = (ms: number) => (Number.isFinite(new Date(ms).getTime()) ? `<t:${Math.floor(ms / 1000)}:R>` : "at a time that can't be read");

/** What Herald remembers about `userId`, the most recent first: each note with its id, its age, and who said it if not them. */
function memoryOf(store: Store, userId: string, requester: Requester): string {
  const whom = userId === requester.id ? "you" : `<@${userId}>`;
  const notes = store.notesOf(userId);
  if (!notes.length) return `I don't remember anything about ${whom}.`;
  const lines = notes.map((n) => `\`#${n.id}\` ${n.text} · ${ago(n.at)}${n.by_user === n.user_id ? "" : ` · from <@${n.by_user}>`}`);
  return [`**What I remember about ${whom}**`, ...lines, "Drop one with `forget <note id>`."].join("\n");
}

// Only a bare `memory`, or one with a mention or an id, and `forget` with a note's id, are built-ins: "forget that" and
// "memory game please" still go to Claude.
export const memoryBuiltins: Builtin[] = [
  {
    usage: "memory",
    about: "what Herald remembers about you",
    pattern: /^memory$/i,
    run: (_, { store, requester }) => memoryOf(store, requester.id, requester),
  },
  {
    usage: "memory <@member>",
    about: "what Herald remembers about someone (a mention or an id)",
    pattern: new RegExp(String.raw`^memory\s+(?:<@!?(${ID_DIGITS})>|(${ID_DIGITS}))$`, "i"),
    monarchOnly: true,
    run: (m, { store, requester }) => memoryOf(store, m[1] ?? m[2]!, requester),
  },
  {
    usage: "forget <note id>",
    about: "drop one of the notes Herald keeps on you (the monarch: anyone's)",
    pattern: /^forget\s+(?:note\s+)?#?(\d{1,15})$/i,
    run: (m, { store, requester }) => {
      const id = Number(m[1]);
      return forgetNoteFor(store, id, requester) ?? `Forgot note #${id}.`;
    },
  },
];
