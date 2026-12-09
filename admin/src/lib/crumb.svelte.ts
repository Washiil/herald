/**
 * What the top bar calls the detail page that's open (a user's name, a decree's number), after its section.
 * A detail page names itself with `nameDetail`; leaving it clears the name.
 */
class Crumb {
	label = $state<string | null>(null);
}

export const crumb = new Crumb();

/** Names the open detail page in the top bar while the calling component is mounted. Call it in a component's script. */
export function nameDetail(label: () => string | null | undefined): void {
	$effect(() => {
		crumb.label = label() ?? null;
	});
	$effect(() => () => {
		crumb.label = null;
	});
}
