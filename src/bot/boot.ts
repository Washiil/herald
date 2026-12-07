import type { Client } from "discord.js";
import { MONARCH_PROMPT } from "../agent/index.ts";
import { config } from "../config/index.ts";
import type { Herald } from "./herald.ts";

/** On login: restore persistent tasks (unless in safe mode) and tell the monarch about any that failed. */
export async function onReady(herald: Herald, client: Client<true>): Promise<void> {
  console.log(`Herald is ready as ${client.user.tag} (model ${config.model}, db ${config.dbPath})`);
  console.log(
    MONARCH_PROMPT
      ? `Using your prompt from ${config.promptPath} (${MONARCH_PROMPT.length} chars).`
      : `No prompt of your own (${config.promptPath} is missing or empty).`,
  );
  if (config.safeMode) {
    console.log("Safe mode: not restoring tasks.");
    return;
  }
  const { restored, failed } = await herald.tasks.restoreAll();
  console.log(`Restored ${restored} task(s); ${failed.length} failed.`);
  if (!failed.length) return;
  await herald.tellUser(
    herald.monarchId,
    `On waking, ${failed.length} task(s) failed to restore:\n${failed.map((f) => `- ${f.row.id} ("${f.row.description}"): ${f.error}`).join("\n")}`,
  );
}
