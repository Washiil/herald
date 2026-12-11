/**
 * Fences Herald puts around what it quotes to Claude (a command, its context, notes, data, an attachment), and the values
 * it shows in them, made so that what's quoted can't pass for Herald's own lines or fences.
 */

/** The tags Herald fences text in. */
const TAG_NAMES = "context|command|data|notes|attachment";

/**
 * What Claude is told about code Herald fences (in <data>), as escapeFenceTags escapes it, so the code it hands back has
 * plain `<` and `>` (what it hands back is unescaped anyway): shared by the decree prompt and the panel's code features,
 * after "In it, " or the like.
 */
export const FENCED_CODE_ESCAPES =
  "a < followed by one of the names Herald's tags use (data, context, command, notes, attachment), even after spaces or a /, is written &lt;, and the first > after it (unless another < comes first) is written &gt;, however far along the line it is: so `i < data.length; i++) f(() => 1)` reads `i &lt; data.length; i++) f(() =&gt; 1)`. That keeps the code from ending the tag; &lt; and &gt; there stand for < and >. Write the code you hand back normally, with plain < and >.";

/** The start of a fence tag, after its `<`: spaces and a slash allowed before its name. */
const TAG_START = `\\s*\\/?\\s*(?:${TAG_NAMES})\\b`;

/**
 * A tag Herald fences text in, opening or closing, with or without its `>` (an unclosed one would take the next `>` it
 * meets, even one of Herald's own). What follows its name stops at the next `<`, so a tag in it (`<data </data`) is a tag
 * of its own, escaped too, nested any depth. Text inside a fence, or quoted into the context, has them escaped, so it
 * can't pass itself off as Herald's own. A fence tag is exactly that: `<`, then spaces and one `/` if any, then a tag's whole
 * name in any case; a look-alike (`<//data>`, a name with a zero-width character inside it, a full-width `＜data＞`) isn't one
 * and isn't escaped.
 */
const FENCE_TAG = new RegExp(`<(${TAG_START}[^<>]*)(>?)`, "gi");

/**
 * A fence tag as escapeFenceTags leaves it: `&lt;`, what followed it (up to its `&gt;`, or to the next escaped fence tag,
 * where escaping stopped at that tag's `<`), and that `&gt;` if it had its `>`.
 */
const ESCAPED_FENCE_TAG = new RegExp(`&lt;(${TAG_START}(?:(?!&gt;|&lt;${TAG_START})[^<>])*)(&gt;)?`, "gi");

/** `text` with any fence tags in it escaped, so it can't close a fence, open one, or pass for one of Herald's own. */
export function escapeFenceTags(text: string): string {
  return text.replace(FENCE_TAG, (_tag, inside: string, close: string) => `&lt;${inside}${close ? "&gt;" : ""}`);
}

/**
 * Undoes escapeFenceTags, and only that: for code Herald fenced that Claude hands back with the escapes copied in (a
 * decree's run_code, create_task and update_task, and the panel's code features, alike), so `i < data.length` is code
 * again. Any other `&lt;` and `&gt;` stay as they are. It can't tell an escape of Herald's from the same characters the
 * code held itself: a literal `&lt;data` (or `&lt;context`, `&lt;command`, `&lt;notes`, `&lt;attachment`), say
 * HTML-escaped text in a string, comes back as `<data`, which shows in the diff before the code is used.
 */
export function unescapeFenceTags(text: string): string {
  return text.replace(ESCAPED_FENCE_TAG, (_tag, inside: string, close: string | undefined) => `<${inside}${close ? ">" : ""}`);
}

/**
 * `text` inside a `<tag attrs>` fence, with any fence tags inside it escaped so it can't close the fence or open another.
 * `attrs` is Herald's own (` about="…"`); a value in it someone chose goes through attr.
 */
export function fence(tag: string, text: string, attrs = ""): string {
  return `<${tag}${attrs}>\n${escapeFenceTags(text)}\n</${tag}>`;
}

/** Each line break and its look-alikes (vertical tab, form feed, next line, line and paragraph separators), with the spaces around. */
const LINE_BREAKS = /\s*[\r\n\v\f\u0085\u2028\u2029]+\s*/g;

/**
 * A value someone or some code chose (a name, a task's description, a kv key, an earlier decree's words), as the context
 * shows it: on one line, with any fence tags escaped, so it can't start a line of Herald's own ("Requested by: …") or
 * show a block (<notes>) in anyone's context. A value with neither reads exactly as it is.
 */
export function inert(text: string): string {
  // (String: a name a partial structure lacks reads as it always did, "null", rather than break the context.)
  return escapeFenceTags(String(text).replace(LINE_BREAKS, " "));
}

/**
 * A fence's attribute, ` name="value"`, for a value someone chose (a name, a file's name): inert, and its double quotes
 * escaped, so it can't end the attribute or the tag and start the fenced text early. An ordinary value reads as it is.
 */
export function attr(name: string, value: string): string {
  return ` ${name}="${inert(value).replaceAll('"', "&quot;")}"`;
}
