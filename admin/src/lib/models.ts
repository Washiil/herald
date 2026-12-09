/** The models Herald offers, as Settings and the Studio show them. */
import type { ModelOption, ModelSettings } from "$api";
import { modelName } from "./format.ts";

/** The models on offer, and herald.toml's own when it isn't one of them (its price unknown). */
export function offeredModels(settings: ModelSettings): ModelOption[] {
	if (settings.models.some((m) => m.id === settings.defaults.model)) return settings.models;
	const own = { id: settings.defaults.model, label: modelName(settings.defaults.model), note: "herald.toml's model", input: Number.NaN, output: Number.NaN };
	return [...settings.models, own];
}
