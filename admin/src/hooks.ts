import { localPath } from "#lib/guild.ts";

/** Every page sits under its server's scope in the URL (/guilds/<server>[/as/<courtier>]/tasks), and routes as its own path (/tasks). */
export const reroute = ({ url }: { url: URL }) => localPath(url.pathname);
