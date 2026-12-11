import { relTime } from "../discord/messages.ts";
import { forgetNoteFor, noteRefusal } from "../runtime/memory.ts";
import { type Builtin, type BuiltinEnv, MEMBER, memberId } from "./types.ts";

/**
 * What Herald remembers about `userId`, the most recent first: each note with its id, its age, and who said it if not
 * them; and how to drop one, when the requester may (noteRefusal).
 */
function memoryOf(userId: string, { store, requester, monarchId }: Pick<BuiltinEnv, "store" | "requester" | "monarchId">): string {
  const whom = userId === requester.id ? "you" : `<@${userId}>`;
  const notes = store.notesOf(userId);
  if (!notes.length) return `I don't remember anything about ${whom}.`;
  const lines = notes.map((n) => `\`#${n.id}\` ${n.text} · ${relTime(n.at)}${n.by_user === n.user_id ? "" : ` · from <@${n.by_user}>`}`);
  const mayForget = noteRefusal(requester, userId, monarchId) === null;
  return [`**What I remember about ${whom}**`, ...lines, ...(mayForget ? ["Drop one with `forget <note id>`."] : [])].join("\n");
}

// Only a bare `memory`, or one naming someone (MEMBER), and `forget` with a note's id, are built-ins: "forget that" and
// "memory game please" still go to Claude. Who may forget what is runtime/memory.ts's to decide.
export const memoryBuiltins: Builtin[] = [
  {
    usage: "memory",
    about: "what Herald remembers about you",
    pattern: /^memory$/i,
    run: (_, env) => memoryOf(env.requester.id, env),
  },
  {
    usage: "memory <@member>",
    about: "what Herald remembers about someone (a mention, an id, @name, or their exact name)",
    pattern: new RegExp(`^memory\\s+${MEMBER}$`, "i"),
    run: async (m, env) => {
      const id = await memberId(m[1]!, env);
      return typeof id === "string" ? memoryOf(id, env) : (id?.reply ?? null);
    },
  },
  {
    usage: "forget <note id>",
    about: "drop a note Herald keeps on someone (one on the monarch: the monarch only)",
    pattern: /^forget\s+(?:note\s+)?#?(\d{1,15})$/i,
    run: (m, { store, requester, monarchId }) => {
      const id = Number(m[1]);
      return forgetNoteFor(store, id, requester, monarchId) ?? `Forgot note #${id}.`;
    },
  },
];
