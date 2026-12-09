/**
 * The colours a chart's series take, in order: the palette's greys (layout.css's --chart-*), every other step first so
 * series side by side or stacked read apart. Red (--brand) isn't among them: it's for the one bar or point a chart singles out.
 */
export const SERIES_COLORS = ["var(--chart-1)", "var(--chart-3)", "var(--chart-5)", "var(--chart-2)", "var(--chart-4)"] as const;

/** The colour of a chart's `i`th series. */
export const seriesColor = (i: number) => SERIES_COLORS[i % SERIES_COLORS.length]!;
