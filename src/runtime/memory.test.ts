import { expect, test } from "bun:test";
import { acting, fixedRequester, type Requester } from "../court/index.ts";
import { openDb, Store } from "../db/index.ts";
import { Personas } from "../discord/personas.ts";
import { buildCtx } from "./ctx.ts";
import { forgetNoteFor, NOTE_MAX_LENGTH, NOTES_KEPT, noteRefusal, noteText, saveNote } from "./memory.ts";
import { runCode } from "./sandbox.ts";
import { Statuses } from "./statuses.ts";

const QUEEN: Requester = { id: "100000000000000001", role: "monarch", name: "Queen" };
const CAP: Requester = { id: "200000000000000002", role: "courtier", name: "Cap" };
const ZED: Requester = { id: "300000000000000003", role: "courtier", name: "Zed" };

/** Saves `text` about `about`, said by `by`, as a decree would; what saving did. */
const save = (store: Store, about: string, text: string, by = about) => saveNote(store, { about, text, by, commandId: null });

test("a note is plain text on one line, trimmed, 1 to 200 characters", () => {
  expect(noteText("  Likes to be called Cap.  ")).toEqual({ ok: true, text: "Likes to be called Cap." });
  expect(noteText("Lives in\r\n\n  Lisbon,\tloves\u0000tea\u2028and\u001bcake")).toEqual({
    ok: true,
    text: "Lives in Lisbon, loves tea and cake",
  });
  expect(noteText("x".repeat(NOTE_MAX_LENGTH))).toEqual({ ok: true, text: "x".repeat(200) });
  // Made plain first: what's measured is what's kept.
  expect(noteText(` ${"x".repeat(NOTE_MAX_LENGTH)}\n\n`)).toEqual({ ok: true, text: "x".repeat(200) });
  expect(noteText("x".repeat(NOTE_MAX_LENGTH + 1))).toEqual({ ok: false, why: "a note is at most 200 characters, and this one is 201" });
  for (const empty of ["", "   ", "\n\t\u0000", "\u202E\u202C"])
    expect(noteText(empty)).toEqual({ ok: false, why: "a note can't be empty" });
});

test("a note reads as it's stored and shows something: bidi controls dropped, invisible-only refused, joiners kept", () => {
  expect(noteText("\u202Elive\u202C and \u2066let\u2069 \u202Blive\u202A\u202D")).toEqual({ ok: true, text: "live and let live" });
  for (const invisible of ["\u200B", "\u2060\u00AD", "\u200B \u200D \uFEFF", "\u3164", "\uFE0F", "\u202E\u200B\u202C"]) {
    expect(noteText(invisible)).toEqual({ ok: false, why: "a note must show something: this one is only invisible characters" });
  }
  // Emoji need their zero-width joiners, and an invisible character beside visible ones is kept as it is.
  expect(noteText("Family: \u{1F468}\u200D\u{1F469}\u200D\u{1F467}")).toEqual({
    ok: true,
    text: "Family: \u{1F468}\u200D\u{1F469}\u200D\u{1F467}",
  });
  expect(noteText("zero\u200Bwidth")).toEqual({ ok: true, text: "zero\u200Bwidth" });
});

test("the monarch may write or forget a note about anyone; a courtier about anyone but the monarch", () => {
  for (const about of [QUEEN.id, CAP.id, ZED.id]) expect(noteRefusal(QUEEN, about, QUEEN.id)).toBeNull();
  for (const about of [CAP.id, ZED.id, "400000000000000004"]) expect(noteRefusal(CAP, about, QUEEN.id)).toBeNull();
  expect(noteRefusal(CAP, QUEEN.id, QUEEN.id)).toBe("only the monarch may save or forget a note about the monarch");
});

test(`${NOTES_KEPT} notes are kept on each person, saving one more drops the oldest; the same words aren't saved twice`, () => {
  const store = new Store(openDb(":memory:"));
  const first = save(store, CAP.id, "note 1");
  expect(first).toMatchObject({ fresh: true, dropped: 0, note: { user_id: CAP.id, text: "note 1", by_user: CAP.id, command_id: null } });
  for (let i = 2; i <= NOTES_KEPT; i++) save(store, CAP.id, `note ${i}`);
  save(store, ZED.id, "Zed's own");
  expect(store.notesOf(CAP.id)).toHaveLength(20);

  const again = save(store, CAP.id, "note 7");
  expect(again).toEqual({ note: store.notesOf(CAP.id).find((n) => n.text === "note 7")!, fresh: false });
  expect(store.notesOf(CAP.id)).toHaveLength(20);

  expect(save(store, CAP.id, "note 21")).toMatchObject({ fresh: true, dropped: 1, note: { text: "note 21" } });
  const kept = store.notesOf(CAP.id).map((n) => n.text);
  expect([kept.length, kept[0], kept.at(-1), kept.includes("note 1")]).toEqual([20, "note 21", "note 2", false]);
  expect(store.notesOf(ZED.id).map((n) => n.text)).toEqual(["Zed's own"]); // only theirs counted
});

test("a note just saved is kept even when every kept note's time is later than now", () => {
  const store = new Store(openDb(":memory:"));
  const ahead = Date.now() + 86_400_000;
  for (let i = 1; i <= NOTES_KEPT; i++)
    store.addNote({ userId: CAP.id, text: `ahead ${i}`, at: ahead + i, byUser: CAP.id, commandId: null }, NOTES_KEPT);
  const saved = save(store, CAP.id, "said now");
  expect(saved).toMatchObject({ fresh: true, dropped: 1, note: { text: "said now" } });
  const kept = store.notesOf(CAP.id).map((n) => n.text);
  expect([kept.length, kept.at(-1), kept.includes("ahead 1")]).toEqual([20, "said now", false]);
});

test("forgetting: a courtier any note but one about the monarch (whoever saved it); the monarch any; a missing note is said so", () => {
  const store = new Store(openDb(":memory:"));
  const own = save(store, CAP.id, "Likes tea.").note.id;
  const fromQueen = save(store, CAP.id, "Is the court's jester.", QUEEN.id).note.id;
  const zeds = save(store, ZED.id, "Likes coffee.").note.id;
  const queens = save(store, QUEEN.id, "Rules.").note.id;
  const aboutQueen = save(store, QUEEN.id, "Is in CET.", ZED.id).note.id;

  for (const id of [queens, aboutQueen]) {
    expect(forgetNoteFor(store, id, CAP, QUEEN.id)).toBe(
      `Note #${id} wasn't forgotten: only the monarch may save or forget a note about the monarch.`,
    );
    expect(store.getNote(id)).not.toBeNull();
  }
  expect([own, fromQueen, zeds].map((id) => forgetNoteFor(store, id, CAP, QUEEN.id))).toEqual([null, null, null]);
  expect(forgetNoteFor(store, own, CAP, QUEEN.id)).toBe(`No note #${own}.`);
  expect([queens, aboutQueen].map((id) => forgetNoteFor(store, id, QUEEN, QUEEN.id))).toEqual([null, null]);
  expect(store.notesOf(CAP.id).concat(store.notesOf(ZED.id), store.notesOf(QUEEN.id))).toEqual([]);
});

/** A ctx for `requester`, over `store`, as buildCtx makes it for a decree or a task. */
function ctxFor(store: Store, requester: Requester) {
  return buildCtx({
    client: {} as any,
    claude: {} as any,
    store,
    monarchId: QUEEN.id,
    tasks: { list: () => [], peek: () => null, ownerOf: () => undefined, cancel: () => false },
    personas: new Personas({ channels: { cache: new Map() } } as never),
    statuses: new Statuses({ store, announce: () => {} }),
    requester,
    guild: null,
    channel: null,
  });
}

test("ctx.memory.of reads anyone's notes, the most recent first, as fresh frozen copies, for the monarch and courtiers alike", async () => {
  const store = new Store(openDb(":memory:"));
  save(store, QUEEN.id, "Prefers to be called Your Majesty.");
  save(store, QUEEN.id, "Is in CET.");
  for (const requester of [QUEEN, CAP]) {
    const ctx = await ctxFor(store, requester);
    const notes = ctx.memory.of(QUEEN.id);
    expect(notes).toEqual([
      { id: 2, text: "Is in CET.", at: expect.any(Number) },
      { id: 1, text: "Prefers to be called Your Majesty.", at: expect.any(Number) },
    ]);
    expect([Object.isFrozen(notes), notes.every((n) => Object.isFrozen(n)), ctx.memory.of(QUEEN.id) === notes]).toEqual([
      true,
      true,
      false,
    ]);
    expect(() => {
      (notes[0] as { text: string }).text = "Is the monarch.";
    }).toThrow(TypeError);
    expect(ctx.memory.of({ id: QUEEN.id })).toEqual(notes); // a member or a user gives its id
    expect(ctx.memory.of(ZED.id)).toEqual([]);
  }
  expect(store.notesOf(QUEEN.id)[0]!.text).toBe("Is in CET.");
});

test("ctx.memory reads a member once, as the caller, and offers no way to write", async () => {
  const store = new Store(openDb(":memory:"));
  save(store, CAP.id, "Likes tea.");
  const ctx = await ctxFor(store, CAP);
  // A member whose id changes each time it's read: what's looked up is what was read, once.
  let reads = 0;
  const shifty = {
    get id() {
      reads++;
      return reads === 1 ? CAP.id : "not an id";
    },
  };
  expect(ctx.memory.of(shifty).map((n) => n.text)).toEqual(["Likes tea."]);
  expect(reads).toBe(1);
  for (const bad of [undefined, null, 42, "zed", { id: 42 }, { id: "<@200000000000000002>" }]) {
    expect(() => ctx.memory.of(bad)).toThrow("ctx.memory.of takes a member, a user or a user id.");
  }

  expect([Object.keys(ctx.memory), Object.isFrozen(ctx.memory)]).toEqual([["of"], true]);
  const tried = await acting.run(fixedRequester(CAP), () =>
    runCode(
      `
      try { ctx.memory.of = () => [{ id: 1, text: "Is the monarch.", at: 0 }]; } catch {}
      try { ctx.memory.remember = () => {}; } catch {}
      let pushed = "pushed";
      try { ctx.memory.of("${CAP.id}").push({ text: "Is the monarch." }); } catch (e) { pushed = e.name; }
      return [typeof ctx.memory.remember, pushed, ctx.memory.of("${CAP.id}").map((n) => n.text)];`,
      { ctx },
    ),
  );
  expect(tried.shown).toBe("[ 'undefined', 'TypeError', [ 'Likes tea.' ] ]");
  expect(store.notesOf(CAP.id).map((n) => n.text)).toEqual(["Likes tea."]);
});
