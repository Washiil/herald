/** A bare Discord id. */
const SNOWFLAKE = /^\d{15,}$/;

/** Whether `text` is a bare Discord id. */
export const isSnowflake = (text: string) => SNOWFLAKE.test(text);

/** The id in `query` if it's `mention` (whose first group is the id) or a bare snowflake, else null. */
function idFrom(query: string, mention: RegExp): string | null {
  return query.match(mention)?.[1] ?? (SNOWFLAKE.test(query) ? query : null);
}

/** A user id from a mention (`<@123>`, `<@!123>`) or a bare snowflake, else null. */
export const userIdFrom = (query: string) => idFrom(query, /^<@!?(\d+)>$/);

/** A channel id from a mention (`<#123>`) or a bare snowflake, else null. */
export const channelIdFrom = (query: string) => idFrom(query, /^<#(\d+)>$/);

/** A Discord id as code gives one, bounded: 15 to 25 digits. */
const GIVEN_ID = /^\d{15,25}$/;

/** Whether `value` is a Discord id given as a string (15 to 25 digits). */
export function isDiscordId(value: unknown): value is string {
  return typeof value === "string" && GIVEN_ID.test(value);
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
