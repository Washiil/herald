import Anthropic from "@anthropic-ai/sdk";
import { Events } from "discord.js";
import { loadConfig } from "./config/index.ts";
import { READY, readContainerInput } from "./container.ts";
import { createClient, disallowedIntentsHelp } from "./discord/client.ts";
import { routeDMs } from "./fleet/dm.ts";
import { Fleet } from "./fleet/host.ts";
import { servePanel } from "./fleet/panel.ts";
import { prepareLaunch } from "./launch.ts";
import { log, setLogLevel } from "./util/log.ts";

const container = process.argv[2] === "container" ? await readContainerInput() : undefined;
const config = container?.config ?? loadConfig();
const launch = container ? undefined : prepareLaunch(config.admin, process.argv[2]);
if (launch) config.admin = launch.admin;
setLogLevel(config.logLevel);
const client = createClient();
const fleet = new Fleet(client, config, container ? new Anthropic({ apiKey: container.apiKey }) : undefined);
routeDMs(fleet);
const panel = servePanel(fleet);
let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(1), 10000).unref();
  try {
    await launch?.stop();
  } catch (err) {
    log.error("Dashboard cleanup failed", err);
    code = 1;
  }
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
  if (!stopping && container) console.log(READY);
  if (!stopping && launch && panel) launch.start(panel.port!, (code) => void stop(code));
} catch (e) {
  log.error("Herald startup failed", e);
  await stop(1);
}
