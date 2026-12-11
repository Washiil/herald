/** The powers the monarch grants courtiers, as the panel reads and changes them. Which powers there are is Herald's to say (GET /api/powers). */
import type { PowerInfo } from "$api";

/** The powers `granted` with power `key` granted (`on`) or taken away, in the registry's order, as Herald stores them. */
export function withPower(offered: readonly PowerInfo[], granted: readonly string[], key: string, on: boolean): string[] {
	return offered.map((power) => power.key).filter((k) => (k === key ? on : granted.includes(k)));
}

/** The labels of the powers `granted`, in the registry's order (a key it no longer knows left out), as a courtier's read. */
export function powerLabels(offered: readonly PowerInfo[], granted: readonly string[]): string[] {
	return offered.filter((power) => granted.includes(power.key)).map((power) => power.label);
}

/** "Kick members, Ban members" for the powers granted, or "No extra powers": a courtier's at a glance. */
export function powersRead(offered: readonly PowerInfo[], granted: readonly string[]): string {
	return powerLabels(offered, granted).join(", ") || "No extra powers";
}
