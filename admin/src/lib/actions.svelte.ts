/**
 * A change the panel makes through the API: it runs, refreshes the queries it affects, and says how it
 * went in a toast (the server's own message when it fails).
 */
import { createMutation, useQueryClient } from "@tanstack/svelte-query";
import { toast } from "svelte-sonner";
import { ApiError } from "./api.ts";
import { keys, type Topic } from "./queries.ts";

export interface ActionOptions<Input, Output> {
	run: (input: Input) => Promise<Output>;
	/** What it makes stale. */
	affects: Topic[];
	/** The toast on success. */
	done: (output: Output, input: Input) => string;
}

export function action<Input, Output>(options: ActionOptions<Input, Output>) {
	const client = useQueryClient();
	return createMutation(() => ({
		mutationFn: options.run,
		onSuccess: (output: Output, input: Input) => {
			toast.success(options.done(output, input));
			for (const topic of options.affects) void client.invalidateQueries({ queryKey: keys[topic] });
		},
		onError: (err: Error) => {
			const problems = err instanceof ApiError ? (err.body.problems ?? []).map((p) => p.message) : [];
			toast.error(err.message, problems.length ? { description: problems.join("\n") } : undefined);
		},
	}));
}
