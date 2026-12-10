/** Rows a fresh database starts with. Each is inserted once, by its migration, so deleting it later sticks. */
export interface Seeds {
  /** Channels blocked from the start. */
  blockedChannels: string[];
}

export const NO_SEEDS: Seeds = { blockedChannels: [] };
