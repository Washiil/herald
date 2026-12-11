/**
 * The commands tasks claim: task.command("random quote", (message, rest) => …) lets a task answer "@herald random quote"
 * itself, and Herald then neither takes it for a decree nor says anything. A claim is a running task's, in its server (a
 * task of no server claims in every server, as it hears every server's events), and a command there is one task's at
 * most: a phrase that is, starts with or begins another task's can't be claimed, so its setup fails, naming that task,
 * and whoever wrote it picks another. Herald's own commands come first, whoever sends them: no task may claim a phrase a
 * built-in takes as typed, and a command a built-in takes is no task's, even one that starts with a phrase claimed.
 * A command is a phrase's when it is the phrase, or starts with it and a space, whatever the case, the runs of spaces,
 * the typographic apostrophes (’ for ') and the Unicode form; what follows goes to the handler as typed (`rest`). The
 * longest phrase that fits wins, so a task may claim "quote" and "quote add" both. Phrases are looked up by a command's
 * first words, so finding one costs what those words do, however many phrases are claimed (see phrasesIn).
 */
import type { Chain } from "../../court/index.ts";
import { oneLine } from "../../util/text.ts";
import { sharesServer } from "./events.ts";

const MAX_PHRASE_LENGTH = 64;
/**
 * The longest a typed word can be and still be one of a phrase's words once matchable: NFC merges at most 4 UTF-16 units
 * into one (a letter and three marks, as ᾂ is), and lowercasing never shortens a word. A longer one isn't normalised at
 * all, as anyone may send one, and NFC's time grows faster than a word's length (it reorders a long run of marks).
 */
const MAX_TYPED_WORD = 4 * MAX_PHRASE_LENGTH;
/** How many phrases a task may claim. */
export const MAX_COMMANDS = 16;
/** A word of a phrase: letters and digits, of any script, and ' - _ . ! ?. */
const WORD = /^[\p{L}\p{M}\p{N}'._!?-]+$/u;
const PHRASE_RULE = `1 to ${MAX_PHRASE_LENGTH} characters: words of letters, digits, ' - _ . ! or ?, apart by spaces`;
/** The apostrophes phones and Macs type for ' (’ and ‘). */
const TYPOGRAPHIC_APOSTROPHES = /[\u2018\u2019]/g;

/** A command's handler, guarded as the task's others are (TaskManager.guard): a run of its task, part of `chain`. */
export type Answer = (chain: Chain, message: unknown, rest: string) => Promise<void>;

/** A phrase a running task claims: whose it is, in which server, and the run of it that answers. */
interface Claim {
  phrase: string;
  taskId: string;
  guildId: string | null;
  /** The run that claimed it last: a later run of the same task takes it over (an update, or its old code put back). */
  run: object;
  answer: Answer;
}

/**
 * Text as phrases are matched: in Unicode's composed form (NFC) and lowercase, with typographic apostrophes as ', so a
 * "what’s up" typed on a phone is the "what's up" a task claimed.
 */
function matchable(text: string): string {
  return text.normalize("NFC").replace(TYPOGRAPHIC_APOSTROPHES, "'").toLowerCase();
}

/**
 * A phrase as task.command was given it, as it's kept: matchable, its words apart by single spaces. Throws if it breaks
 * the rule.
 */
export function commandPhrase(given: unknown): string {
  const phrase = typeof given === "string" ? oneLine(matchable(given)) : "";
  if (phrase && phrase.length <= MAX_PHRASE_LENGTH && phrase.split(" ").every((word) => WORD.test(word))) return phrase;
  throw new Error(
    `task.command takes a phrase of ${PHRASE_RULE}: got ${typeof given === "string" ? JSON.stringify(given) : typeof given}.`,
  );
}

/**
 * The phrases `command` could be the command of: its first word, its first two, and so on, shortest first, each word made
 * matchable once, with where each one's last word ends. They stop at a word too long to be a phrase's (left as typed: see
 * MAX_TYPED_WORD), or a phrase too long to be one, so a message costs no more than its first few words, whatever follows.
 */
function phrasesIn(command: string): { phrase: string; end: number }[] {
  const phrases: { phrase: string; end: number }[] = [];
  let phrase = "";
  for (const word of command.matchAll(/\S+/g)) {
    if (word[0].length > MAX_TYPED_WORD) break;
    phrase = phrase ? `${phrase} ${matchable(word[0])}` : matchable(word[0]);
    if (phrase.length > MAX_PHRASE_LENGTH) break;
    phrases.push({ phrase, end: word.index + word[0].length });
  }
  return phrases;
}

/** Whether two phrases would take some of the same commands: one is the other, or its first words. */
function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b} `) || b.startsWith(`${a} `);
}

/** Why `phrase` can't be claimed while `held`, another task's, is. */
function clash(phrase: string, held: Claim): string {
  if (held.phrase === phrase) return `"${phrase}" is task ${held.taskId}'s command already: pick another phrase.`;
  return `"${phrase}" overlaps "${held.phrase}", task ${held.taskId}'s command (one starts with the other): pick another phrase.`;
}

/** The phrases running tasks claim: who holds each, where, and whose a command is. */
export class CommandClaims {
  /** The claims on each phrase: one at most in any server (one of a task of no server being in all of them). */
  private readonly byPhrase = new Map<string, Claim[]>();

  /** `builtinUsage` names the built-in that takes a command as typed ("stop <task id>"), or null: it's never a task's. */
  constructor(private readonly builtinUsage: (text: string) => string | null) {}

  /**
   * Gives `claim`'s phrase to its task, answered by its run from now on. Throws if a built-in takes the phrase, or another
   * task's phrase overlaps it in a server that meets the claim's (sharesServer).
   */
  claim(claim: Claim): void {
    const builtin = this.builtinUsage(claim.phrase);
    if (builtin)
      throw new Error(`"${claim.phrase}" is Herald's own command (\`${builtin}\`), which no task may claim: pick another phrase.`);
    const other = [...this.byPhrase.values()]
      .flat()
      .find((c) => c.taskId !== claim.taskId && sharesServer(c.guildId, claim.guildId) && overlaps(c.phrase, claim.phrase));
    if (other) throw new Error(clash(claim.phrase, other));
    // Its own claim from an earlier run (an update, or its old code put back) is taken over; other servers' stay.
    const others = (this.byPhrase.get(claim.phrase) ?? []).filter((c) => c.taskId !== claim.taskId);
    this.byPhrase.set(claim.phrase, [...others, claim]);
  }

  /** Lets go of task `taskId`'s phrases, but those its run `keep` answers. */
  release(taskId: string, keep?: object): void {
    for (const [phrase, claims] of this.byPhrase) {
      const left = claims.filter((c) => c.taskId !== taskId || c.run === keep);
      if (left.length) this.byPhrase.set(phrase, left);
      else this.byPhrase.delete(phrase);
    }
  }

  /**
   * The claim `command`, given in server `guildId`, is, and what follows its phrase: of the phrases claimed there that the
   * command is or starts with, the longest. Null if it's no task's, or a built-in takes it: as typed, or as the claim reads
   * it (its phrase, then the rest as typed), since normalising can only make a built-in's pattern, ASCII and blind to case,
   * match more ("blocK" with a Kelvin sign is "block"). The rest isn't normalised, as all of it could take long (see
   * MAX_TYPED_WORD). Built-ins are asked only once a phrase fits, so a message no task claims costs nothing more.
   */
  find(command: string, guildId: string | null): { claim: Claim; rest: string } | null {
    for (const { phrase, end } of phrasesIn(command).reverse()) {
      const claim = this.byPhrase.get(phrase)?.find((c) => sharesServer(c.guildId, guildId));
      if (!claim) continue;
      const rest = command.slice(end).trim();
      return this.builtinUsage(command) || this.builtinUsage(`${phrase} ${rest}`) ? null : { claim, rest };
    }
    return null;
  }
}
