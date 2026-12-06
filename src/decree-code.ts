import type { CodeEntry, CommandRow } from "./db/index.ts";

/** The snippets a decree ran, in order (stored as JSON on its command row). */
export function decreeSnippets(row: CommandRow): CodeEntry[] {
  return JSON.parse(row.code) as CodeEntry[];
}

/** Renders snippets as one numbered JavaScript listing. */
export function formatSnippets(snippets: CodeEntry[]): string {
  return snippets.map((s, i) => `// ${i + 1}. ${s.tool}: ${s.description}\n${s.code}`).join("\n\n");
}
