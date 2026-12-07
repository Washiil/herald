import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readMonarchPrompt, withMonarchPrompt } from "./monarch-prompt.ts";

const dir = mkdtempSync(join(tmpdir(), "herald-prompt-"));
const file = (name: string, text: string) => {
  const path = join(dir, name);
  writeFileSync(path, text);
  return path;
};

test("the monarch's prompt is read without its comments; a missing or comment-only file is empty", () => {
  expect(readMonarchPrompt(join(dir, "missing.md"))).toBe("");
  expect(readMonarchPrompt(file("template.md", "<!-- Write your instructions here.\n  Like this. -->\n\n"))).toBe("");
  expect(readMonarchPrompt(file("mine.md", "<!-- tone -->\nSpeak like a town crier.\n<!-- defaults -->\n- Summaries are bullet points.\n"))).toBe(
    "Speak like a town crier.\n\n- Summaries are bullet points.",
  );
});

test("the monarch's prompt follows the base prompt under its own heading, or is left out", () => {
  expect(withMonarchPrompt("BASE", "")).toBe("BASE");
  const full = withMonarchPrompt("BASE", "Speak like a town crier.");
  expect(full).toStartWith("BASE\n\n# The monarch's standing instructions\n");
  expect(full).toEndWith("\n\nSpeak like a town crier.");
});
