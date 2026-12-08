/** Herald's code problems as Monaco markers. Pure (Monaco's numbers are copied here), so `bun test` can check it. */
import type { CodeProblem } from "$api";

/** Monaco's MarkerSeverity.Error. */
const ERROR = 8;

export interface Marker {
	severity: number;
	message: string;
	source: string;
	startLineNumber: number;
	startColumn: number;
	endLineNumber: number;
	endColumn: number;
}

/**
 * One marker per problem. A problem with a line but no column marks that whole line; one with neither
 * marks the first line, so it's still seen. Lines past the end of the code are pulled back onto it.
 */
export function problemMarkers(problems: CodeProblem[], lines: string[]): Marker[] {
	return problems.map((p) => {
		const line = Math.min(Math.max(p.line ?? 1, 1), Math.max(lines.length, 1));
		const length = lines[line - 1]?.length ?? 0;
		const start = p.column ?? 1;
		return {
			severity: ERROR,
			message: p.message,
			source: p.kind === "blocked" ? "Herald (blocked)" : "Herald (syntax)",
			startLineNumber: line,
			startColumn: start,
			endLineNumber: line,
			endColumn: p.column ? start + 1 : length + 1,
		};
	});
}
