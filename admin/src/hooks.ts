import { localPath } from "#lib/guild.ts";
export const reroute = ({url}: {url: URL}) => localPath(url.pathname);
