/** A Discord id's digits: 15 to 25 (a snowflake has at most 20, so a longer run of digits is no one's id). */
const ID = String.raw`\d{15,25}`;
/** A bare Discord id. */
const SNOWFLAKE = new RegExp(`^${ID}$`);
const USER_MENTION = new RegExp(`^<@!?(${ID})>$`);
const CHANNEL_MENTION = new RegExp(`^<#(${ID})>$`);

/** Whether `text` is a bare Discord id. */
export const isSnowflake = (text: string) => SNOWFLAKE.test(text);

/** The id in `query` if it's `mention` (whose first group is the id) or a bare snowflake, else null. */
function idFrom(query: string, mention: RegExp): string | null {
  return query.match(mention)?.[1] ?? (SNOWFLAKE.test(query) ? query : null);
}

/** A user id from a mention (`<@123>`, `<@!123>`) or a bare snowflake, else null. */
export const userIdFrom = (query: string) => idFrom(query, USER_MENTION);

/** A channel id from a mention (`<#123>`) or a bare snowflake, else null. */
export const channelIdFrom = (query: string) => idFrom(query, CHANNEL_MENTION);

/** Whether `value` is a Discord id given as a string (15 to 25 digits). */
export function isDiscordId(value: unknown): value is string {
  return typeof value === "string" && SNOWFLAKE.test(value);
}

/**
 * A Discord id from what code gave: the id itself, or something holding it as `id` (a GuildMember, a User, a channel),
 * read once, in the caller's context. Throws an error saying `problem` if it isn't one.
 */
export function idOf(value: unknown, problem: string): string {
  const id = typeof value === "string" ? value : typeof value === "object" && value !== null ? (value as { id?: unknown }).id : undefined;
  if (isDiscordId(id)) return id;
  throw new Error(problem);
}
