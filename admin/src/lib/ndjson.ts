/** Reading newline-delimited JSON as it arrives. Pure, so `bun test` can check it. */

/** The whole lines in what's arrived so far (`pending`, then `chunk`), and the unfinished last one, kept for the next chunk. */
export function takeLines(pending: string, chunk: string): { lines: string[]; rest: string } {
	const lines = (pending + chunk).split("\n");
	const rest = lines.pop()!;
	return { lines: lines.filter((line) => line.trim()), rest };
}
