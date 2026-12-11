import { REST, Routes } from "discord.js";
import { loadConfig } from "../config/index.ts";
import { isDiscordId } from "../util/snowflake.ts";
import { migrateLegacy } from "./storage.ts";

const config = loadConfig();
const id = process.argv[3];
if (process.argv[2] !== "--guild-id" || !isDiscordId(id)) throw Error("Specify --guild-id <id>");
const discord = new REST().setToken(config.discordToken);
const guild = (await discord.get(Routes.guild(id))) as { id: string; name: string };
if (guild.id !== id) throw Error("Discord did not confirm the selected server");
migrateLegacy(config.dbPath, config.dataRoot, id);
console.log("Migrated to", guild.name, id);
