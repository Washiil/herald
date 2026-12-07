/** Rows a fresh database starts with. Each is inserted once, by its migration, so deleting it later sticks. */
export interface Seeds {
  /** Orders available from the start (e.g. the built-in summary). */
  orders: { name: string; description: string; code: string }[];
  /** Channels blocked from the start. */
  blockedChannels: string[];
}

export const NO_SEEDS: Seeds = { orders: [], blockedChannels: [] };
