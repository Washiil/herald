/** The pieces of Discord's API routes, as discord.js writes them, that the court's route patterns are built from. */

/** An id where a route has one, as a pattern: any run of digits (routeAsWritten refuses one led by a zero). */
export const ID = String.raw`\d+`;
/** `@me` where a route names a member, as written and as discord.js's Routes encode it: Herald itself. */
export const SELF = new Set(["@me", "%40me"]);
/** A member a route names: by id, or as `@me`. */
export const MEMBER = `(?:${ID}|@me|%40me)`;
