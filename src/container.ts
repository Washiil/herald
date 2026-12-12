import { readlinkSync, writeFileSync } from "node:fs";
import type { Config } from "./config/index.ts";

/** Sent once over stdin. Never put this payload in Compose, argv, logs or the data volume. */
export interface ContainerInput {
  config: Config;
  apiKey: string;
  prompt: string;
}

export const READY = "Herald container ready.";

export async function readContainerInput() {
  let input: ContainerInput & { ns: string };
  try {
    input = JSON.parse(await Bun.stdin.text());
  } catch {
    throw Error("Missing container configuration. Start with make secure.");
  }
  const { config, apiKey, prompt } = input;
  if (input.ns !== readlinkSync("/proc/self/ns/net")) throw Error("Herald did not join the filtered network.");
  config.dataRoot = "/data";
  config.dbPath = "/app/herald.db";
  config.promptPath = "/tmp/prompt.md";
  writeFileSync(config.promptPath, prompt, { flag: "wx", mode: 0o600 });
  // Only the firewall publishes this port, always on the host's loopback.
  config.admin.host = "0.0.0.0";
  config.admin.port = 8787;
  return { config, apiKey };
}
