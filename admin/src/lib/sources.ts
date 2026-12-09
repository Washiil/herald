/**
 * What spends on Claude (usage's `source`), as charts and the live feed name and colour it. One place, so they agree.
 * Every other grey of the chart palette, so stacked sources stay apart.
 */
export const SOURCES = {
	decree: { label: "Decrees", noun: "A decree", color: "var(--chart-1)" },
	ai: { label: "ctx.ai", noun: "ctx.ai", color: "var(--chart-3)" },
	admin: { label: "Panel AI", noun: "The panel's AI", color: "var(--chart-5)" },
} as const;

export type Source = keyof typeof SOURCES;

export const isSource = (source: string): source is Source => source in SOURCES;
