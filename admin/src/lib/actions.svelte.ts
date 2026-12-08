/**
 * A change the panel makes through the API: it runs, refreshes the queries it affects, and says how it
 * went in a toast (the server's own message when it fails).
 */
import { createMutation, useQueryClient } from "@tanstack/svelte-query";
import { toast } from "svelte-sonner";
import { ApiError } from "./api.ts";
import { keys, type Topic } from "./queries.ts";

/** How it went: a line, and optionally a tone other than success and more detail under it. */
export type Outcome = string | { text: string; tone?: "success" | "info" | "warning"; description?: string };

export interface ActionOptions<Input, Output> {
	run: (input: Input) => Promise<Output>;
	/** What it makes stale. */
	affects: Topic[];
	/** The toast on success. */
	done: (output: Output, input: Input) => Outcome;
	/** Anything else to do when it fails (the toast is shown either way). */
	failed?: (err: Error, input: Input) => void;
}

export function action<Input, Output>(options: ActionOptions<Input, Output>) {
	const client = useQueryClient();
	return createMutation(() => ({
		mutationFn: options.run,
		onSuccess: (output: Output, input: Input) => {
			const outcome = options.done(output, input);
			const { text, tone = "success", description } = typeof outcome === "string" ? { text: outcome } : outcome;
			toast[tone](text, description ? { description } : undefined);
			for (const topic of options.affects) void client.invalidateQueries({ queryKey: keys[topic] });
		},
		onError: (err: Error, input: Input) => {
			const problems = err instanceof ApiError ? (err.body.problems ?? []).map((p) => p.message) : [];
			toast.error(err.message, problems.length ? { description: problems.join("\n") } : undefined);
			options.failed?.(err, input);
		},
	}));
}
