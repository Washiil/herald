import type { CodeEntry, CommandRow } from "./schema.ts";

/** The snippets a decree ran, in order (stored as JSON on its command row). */
export function commandCode(row: Pick<CommandRow, "code">): CodeEntry[] {
  return JSON.parse(row.code) as CodeEntry[];
}

/** Renders snippets as one numbered JavaScript listing. */
export function formatCode(entries: CodeEntry[]): string {
  return entries.map((s, i) => `// ${i + 1}. ${s.tool}: ${s.description}\n${s.code}`).join("\n\n");
}
