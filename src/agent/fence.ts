/** Tags Herald fences text in. Text inside a fence has them escaped, so it can't pass itself off as Herald's own. */
const FENCE_TAG = /<(\/?\s*(?:context|command|data|notes)\b[^>]*)>/gi;

/** `text` inside a `<tag attrs>` fence, with any fence tags inside it escaped so it can't close the fence or open another. */
export function fence(tag: string, text: string, attrs = ""): string {
  return `<${tag}${attrs}>\n${text.replace(FENCE_TAG, "&lt;$1&gt;")}\n</${tag}>`;
}
