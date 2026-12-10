/**
 * Code no decree or task may run, whoever gave it: a blocklist checked before any generated code is compiled. It catches
 * the obvious routes to Herald's secrets and to the host (the bot token, `process`, `globalThis`, `eval`...) and to
 * callbacks that would run outside Herald's guards (workers, message channels, finalizers), whether Claude writes them by
 * mistake or is talked into it. Like the other guards it isn't a sandbox: deliberately obfuscated code can get past a
 * pattern. To block something new, add a rule.
 */

interface CodeRule {
  pattern: RegExp;
  /** What the pattern would reach, for the refusal; rules sharing one are listed together in the decree prompt. */
  what: string;
  /** What the pattern catches, as the decree prompt lists it (blockedCodeList), so Claude knows what not to write. */
  names: string;
  /**
   * Match the raw text. By default rules see the code with the contents of strings, templates and
   * comments blanked, so words in prompts and messages ("process", "global") don't trip them.
   */
  inText?: boolean;
}

const BLOCKED_CODE: CodeRule[] = [
  { pattern: /\.\s*token\b/, what: "reading Herald's bot token", names: ".token" },
  { pattern: /\[\s*(["'`])token\1\s*\]/, what: "reading Herald's bot token", names: '["token"]', inText: true },
  {
    pattern: /\b(DISCORD_TOKEN|ANTHROPIC_API_KEY|HERALD_ADMIN_TOKEN|HERALD_ADMIN_COURTIER_TOKEN|DISCORD_CLIENT_SECRET)\b/,
    what: "naming Herald's secrets",
    names: "their environment variables' names, even in a string",
    inText: true,
  },
  { pattern: /\bprocess\b/, what: "the host process (environment variables, exiting)", names: "process" },
  { pattern: /\b(globalThis|global)\b/, what: "the global scope", names: "globalThis, global" },
  // `self` too, but only bare: `m.self` and `{ self: ... }` are anyone's own.
  { pattern: /(?<![.$\w])self\b(?!\s*:)/, what: "the global scope", names: "self" },
  {
    pattern: /\bBun\b|\brequire\s*\(|\bimport\s*\(|\bimport\.meta\b/,
    what: "loading modules or the runtime",
    names: "Bun, require, import(), import.meta",
  },
  {
    pattern: /\beval\s*\(|\bFunction\s*\(|\bconstructor\b|\bShadowRealm\b/,
    what: "compiling new code at runtime",
    names: "eval, Function, .constructor, ShadowRealm",
  },
  // Bun runs their callbacks with no async context, outside the guards (context-guard.ts binds them anyway).
  {
    pattern: /\b(Worker|MessageChannel|MessagePort|BroadcastChannel|FinalizationRegistry|WeakRef)\b/,
    what: "workers, message channels and finalizers, whose callbacks would run outside Herald's guards",
    names: "Worker, MessageChannel, MessagePort, BroadcastChannel, FinalizationRegistry, WeakRef",
  },
];

/**
 * Everything BLOCKED_CODE refuses, for the decree prompt: each thing it would reach, then what it catches, as in
 * "the global scope — globalThis, global, self", joined by semicolons. Built from the rules, so it can't drift from them.
 */
export function blockedCodeList(): string {
  const byWhat = new Map<string, string[]>();
  for (const rule of BLOCKED_CODE) byWhat.set(rule.what, [...(byWhat.get(rule.what) ?? []), rule.names]);
  return [...byWhat].map(([what, names]) => `${what} — ${names.join(", ")}`).join("; ");
}

/** Why code containing `found` (which would reach `what`) won't run, for whoever wrote it: Claude, or a person in the panel. */
export function blockedMessage(found: string, what: string): string {
  return `Herald refuses to run code containing \`${found}\` (${what}). This holds for every decree and task.`;
}

/** Thrown at Claude's code: the refusal, and what to do instead. */
export class CodeBlockedError extends Error {
  constructor(found: string, what: string) {
    super(`${blockedMessage(found, what)} Don't try to get around it: do the job without it, or report that it can't be done.`);
    this.name = "CodeBlockedError";
  }
}

/**
 * `code` with the contents of string literals, template text and comments replaced by spaces, so
 * only the code itself is left to match. Template interpolations (`${...}`) are code and are kept.
 */
export function blankStrings(code: string): string {
  const out = code.split("");
  const blank = (from: number, to: number) => {
    for (let k = from; k < Math.min(to, code.length); k++) if (out[k] !== "\n") out[k] = " ";
  };
  /** Brace depths at which an open `${` returns to its template. */
  const interpolations: number[] = [];
  let depth = 0;
  let i = 0;

  /** Blanks template text from `i` up to the closing backtick or the next `${`, and returns where code resumes. */
  const templateText = (start: number): number => {
    let j = start;
    while (j < code.length && code[j] !== "`" && !(code[j] === "$" && code[j + 1] === "{")) j += code[j] === "\\" ? 2 : 1;
    blank(start, j);
    if (code[j] !== "$") return j + 1;
    interpolations.push(depth++);
    return j + 2;
  };

  while (i < code.length) {
    const c = code[i];
    const next = code[i + 1];
    if (c === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? code.indexOf("\n", i) : code.indexOf("*/", i + 2);
      const end = close < 0 ? code.length : next === "/" ? close : close + 2;
      blank(i, end);
      i = end;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < code.length && code[j] !== c && code[j] !== "\n") j += code[j] === "\\" ? 2 : 1;
      blank(i + 1, j);
      i = j + 1;
    } else if (c === "`") {
      i = templateText(i + 1);
    } else if (c === "}" && interpolations.at(-1) === depth - 1) {
      interpolations.pop();
      depth--;
      i = templateText(i + 1);
    } else {
      if (c === "{") depth++;
      if (c === "}") depth--;
      i++;
    }
  }
  return out.join("");
}

/** The first blocked pattern in `code`, what it would reach and where it starts, or null if there's none. */
export function blockedCode(code: string): { found: string; what: string; index: number } | null {
  const bare = blankStrings(code);
  for (const rule of BLOCKED_CODE) {
    const match = (rule.inText ? code : bare).match(rule.pattern);
    if (match) return { found: match[0], what: rule.what, index: match.index! };
  }
  return null;
}

/** Throws CodeBlockedError if `code` contains a blocked pattern. */
export function checkCode(code: string): void {
  const blocked = blockedCode(code);
  if (blocked) throw new CodeBlockedError(blocked.found, blocked.what);
}
