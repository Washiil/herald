/** Keyboard shortcuts as this machine names them. */

/** The key shortcuts are held with: ⌘ on a Mac, Ctrl elsewhere. */
export const MOD = typeof navigator !== "undefined" && /Mac|iP(hone|ad)/.test(navigator.platform) ? "⌘" : "Ctrl";

/** Whether a key event holds that key. */
export const withMod = (event: KeyboardEvent): boolean => event.metaKey || event.ctrlKey;
