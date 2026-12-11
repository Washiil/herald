import { Events } from "discord.js";
import { loadConfig } from "./config/index.ts";
import { createClient, disallowedIntentsHelp } from "./discord/client.ts";
import { routeDMs } from "./fleet/dm.ts";
import { Fleet } from "./fleet/host.ts";
import { servePanel } from "./fleet/panel.ts";
import { log, setLogLevel } from "./util/log.ts";

const config = loadConfig();
setLogLevel(config.logLevel);
const client = createClient();
const fleet = new Fleet(client, config);
routeDMs(fleet);
const panel = servePanel(fleet);
let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 10000).unref();
  await panel?.stop(true);
  await fleet.stop();
  await client.destroy();
  process.exit(code);
}
for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => void stop(0));
client.on(Events.Error, (e) => log.error("Discord", e));
client.on(Events.ShardDisconnect, (event) => {
  const help = disallowedIntentsHelp(event.code);
  if (help) {
    log.error(help);
    void stop(1);
  }
});
try {
  await client.login(config.discordToken);
} catch (e) {
  log.error("Discord login failed", e);
  await stop(1);
}
