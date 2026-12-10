/**
 * What Herald remembers about people: a few short notes on each person, kept across servers, of durable things said about
 * them (what they like to be called, their preferences, a running joke, their timezone), by themselves or by someone in
 * the court. Decrees save and drop them (the remember and forget tools, the forget built-in), the monarch edits them in the
 * panel, and code reads them (ctx.memory.of). A person's latest notes go into the context of every decree they give,
 * fenced as things said, never instructions; even so, a note is text put before Claude, so who may write one is the real
 * guard, decided here (noteRefusal) from who gave the decree: anyone in the court may read anyone's notes and write or
 * forget notes about anyone but the monarch, whose notes are the monarch's alone. Code may only read them.
 */
import { isMonarch, type Requester } from "../court/index.ts";
import type { NoteRow, Store } from "../db/index.ts";

/** The longest a note may be, in characters, once made plain. */
export const NOTE_MAX_LENGTH = 200;
/** How many notes are kept on each person: saving one more drops the oldest. */
export const NOTES_KEPT = 20;
/** How many of the requester's notes, the most recent, go into a decree's context. */
export const NOTES_IN_CONTEXT = 8;

/** A note as code sees it (ctx.memory.of): its id, its words, and when it was saved. */
export interface NoteView {
  id: number;
  text: string;
  at: number;
}

/** A person's notes as code sees them, the most recent first: a fresh, frozen copy holding only plain values. */
export function notesView(store: Store, userId: string): readonly Readonly<NoteView>[] {
  return Object.freeze(store.notesOf(userId).map((n) => Object.freeze({ id: n.id, text: n.text, at: n.at })));
}

/** Each run of whitespace or control characters (a line break among them), which a note turns into one space. */
const NOT_PLAIN = /[\s\p{Cc}]+/gu;
/** Bidirectional embeddings, overrides and isolates, which could make a note read otherwise than it's stored: dropped. */
const BIDI_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
/**
 * A character that shows: not whitespace, a control, nor one Unicode says to draw as nothing (zero-width spaces and joiners,
 * soft hyphens, word joiners, fillers, variation selectors).
 */
const VISIBLE = /[^\s\p{Cc}\p{Default_Ignorable_Code_Point}]/u;

/**
 * `text` as a note: plain (bidi controls dropped, each run of whitespace or control characters one space) and trimmed, or
 * why it can't be one. Zero-width joiners stay, as emoji need them, but a note must show at least one character.
 */
export function noteText(text: string): { ok: true; text: string } | { ok: false; why: string } {
  const plain = text.replace(BIDI_CONTROLS, "").replace(NOT_PLAIN, " ").trim();
  if (!plain) return { ok: false, why: "a note can't be empty" };
  if (!VISIBLE.test(plain)) return { ok: false, why: "a note must show something: this one is only invisible characters" };
  if (plain.length > NOTE_MAX_LENGTH) {
    return { ok: false, why: `a note is at most ${NOTE_MAX_LENGTH} characters, and this one is ${plain.length}` };
  }
  return { ok: true, text: plain };
}

/**
 * Why `requester` may not write (save) or forget a note about user `about`, or null if they may: the monarch may about
 * anyone, a courtier about anyone but the monarch (`monarchId`), whose notes are the monarch's alone. Reading isn't
 * checked: anyone in the court may read anyone's notes. The one place the rule lives; callers pass who gave the decree.
 */
export function noteRefusal(requester: Requester, about: string, monarchId: string): string | null {
  if (isMonarch(requester) || about !== monarchId) return null;
  return "only the monarch may save or forget a note about the monarch";
}

/** The note about user `about` that holds these words already (`text` being a note, from noteText), if there is one. */
export function noteWithWords(store: Store, about: string, text: string): NoteRow | undefined {
  return store.notesOf(about).find((note) => note.text === text);
}

/** What saving a note did: saved it (dropping `dropped` older ones, to keep NOTES_KEPT), or found the same words kept already. */
export type SavedNote = { note: NoteRow; fresh: true; dropped: number } | { note: NoteRow; fresh: false };

/**
 * Saves a note about user `about`, said by `by` (in decree `commandId`, or null in the panel), keeping their NOTES_KEPT
 * most recent. `text` must already be a note (noteText); the same words, kept about them already, aren't saved twice.
 * Who may save it is the caller's to check (noteRefusal).
 */
export function saveNote(store: Store, n: { about: string; text: string; by: string; commandId: number | null }): SavedNote {
  const same = noteWithWords(store, n.about, n.text);
  if (same) return { note: same, fresh: false };
  const added = store.addNote({ userId: n.about, text: n.text, at: Date.now(), byUser: n.by, commandId: n.commandId }, NOTES_KEPT);
  return { ...added, fresh: true };
}

/**
 * Drops note `id` on `requester`'s behalf, as the forget tool and built-in do: why it can't be (there's no such note, or
 * noteRefusal refuses it), or null once it's gone.
 */
export function forgetNoteFor(store: Store, id: number, requester: Requester, monarchId: string): string | null {
  const note = store.getNote(id);
  if (!note) return `No note #${id}.`;
  const refused = noteRefusal(requester, note.user_id, monarchId);
  if (refused) return `Note #${id} wasn't forgotten: ${refused}.`;
  store.deleteNote(id);
  return null;
}
