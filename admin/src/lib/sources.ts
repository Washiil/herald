import { SERIES_COLORS } from "./charts.ts";

/** What spends on Claude (usage's `source`), as charts and the live feed name and colour it. One place, so they agree. */
export const SOURCES = {
	decree: { label: "Decrees", noun: "A decree", color: SERIES_COLORS[0] },
	ai: { label: "ctx.ai", noun: "ctx.ai", color: SERIES_COLORS[1] },
	admin: { label: "Panel AI", noun: "The panel's AI", color: SERIES_COLORS[2] },
} as const;

export type Source = keyof typeof SOURCES;

export const isSource = (source: string): source is Source => source in SOURCES;
