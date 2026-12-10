/**
 * Fences Herald puts around what it quotes to Claude (a command, its context, notes, data, an attachment), and the values
 * it shows in them, made so that what's quoted can't pass for Herald's own lines or fences.
 */

/**
 * A tag Herald fences text in, opening or closing, with or without its `>` (an unclosed one would take the next `>` it
 * meets, even one of Herald's own). Text inside a fence, or quoted into the context, has them escaped, so it can't pass
 * itself off as Herald's own.
 */
const FENCE_TAG = /<(\s*\/?\s*(?:context|command|data|notes|attachment)\b[^>]*)(>?)/gi;

/** `text` with any fence tags in it escaped, so it can't close a fence, open one, or pass for one of Herald's own. */
export function escapeFenceTags(text: string): string {
  return text.replace(FENCE_TAG, (_tag, inside: string, close: string) => `&lt;${inside}${close ? "&gt;" : ""}`);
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
