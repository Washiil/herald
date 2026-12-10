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
