import { z } from "zod";
import { blockedCode, CodeBlockedError } from "../court/index.ts";
import { syntaxProblem } from "../runtime/sandbox.ts";
import type { CodeProblem } from "./api.ts";
import { apiError } from "./registry.ts";

/** Task or order code sent to the panel, up to 100 KB. */
export const codeSchema = z.string().max(100_000);

/** 1-based line and column of `index` in `text`. */
function positionOf(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, index).split("\n");
  return { line: before.length, column: before.at(-1)!.length + 1 };
}

/**
 * What would stop `code` from running as a task or order: a blocked pattern (the same check every
 * decree, task and order gets) and a syntax error. Nothing is run.
 */
export function validateCode(code: string): CodeProblem[] {
  const problems: CodeProblem[] = [];
  const blocked = blockedCode(code);
  if (blocked) {
    const { message } = new CodeBlockedError(blocked.found, blocked.what);
    problems.push({ kind: "blocked", message, ...positionOf(code, blocked.index) });
  }
  const syntax = syntaxProblem(code);
  if (syntax) problems.push({ kind: "syntax", ...syntax });
  return problems;
}

/** A 400 listing what stops `code` from running, or null if nothing does. */
export function codeRefusal(code: string): Response | null {
  const problems = validateCode(code);
  return problems.length ? apiError("The code can't run.", 400, { problems }) : null;
}
