import type { BunRequest, Server } from "bun";
import { z } from "zod";
import type { Herald } from "../bot/herald.ts";
import { errorMessage } from "../util/errors.ts";
import { logger } from "../util/log.ts";
import { isDiscordId } from "../util/snowflake.ts";
import type { SqlRunner } from "./ai/sql.ts";
import type { ApiError, SessionUser } from "./api.ts";
import type { Access, Auth } from "./auth.ts";
import { type EventHub, HEARTBEAT_MS } from "./events.ts";
import type { DiscordOAuth } from "./oauth.ts";

const log = logger("admin");

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** What the panel's routes work with. Built once per server; the token stays inside `auth`. */
export interface AdminServices {
  herald: Herald;
  auth: Auth;
  hub: EventHub;
  /** Read-only SQL for the AI, in a child process. */
  sql: SqlRunner;
  /** Signing in with Discord, when it's set up. */
  oauth?: DiscordOAuth;
}

/** Who is asking, as a route's `run` is told: anyone (null) on a public route, else the session's user, whom `access` let in. */
type AskerOf<A extends Access> = A extends "public" ? SessionUser | null : SessionUser;

/** What a route's `run` gets: the services, the request, who is asking, and its validated path params, body and query. */
export interface RouteContext<Body, Query, Params, User> extends AdminServices {
  req: BunRequest;
  server: Server<undefined>;
  user: User;
  params: Params;
  body: Body;
  query: Query;
}

/** One API endpoint. */
export interface ApiRoute<Body = undefined, Query = undefined, Params = Record<string, string>, A extends Access = Access> {
  method: Method;
  /** A Bun route path, e.g. "/api/tasks/:id". */
  path: string;
  /** Validates the JSON body; `run` gets the parsed value. A body that fails gets a 400 listing the issues. */
  body?: z.ZodType<Body>;
  /** Validates the query string (each parameter as a string, see `param`), likewise. */
  query?: z.ZodType<Query>;
  /**
   * Validates the path's params (every one `run` reads: the rest are dropped), with `pathParam`'s helpers; one that fails
   * gets a 400 saying what it should be. Left out, `run` gets them as strings, unchecked.
   */
  params?: z.ZodType<Params>;
  /**
   * Who may call it: "public" (no session; only login), "court" (the monarch or any courtier) or "monarch". Left out, a
   * read is "court" and anything that changes something is "monarch", so a new mutation is closed to courtiers until it opts out.
   */
  access?: A;
  /** Seconds the request may sit idle before Bun drops it (its default is 10): longer for slow work, 0 for never (a stream). */
  timeout?: number;
  /** Returns a Response, sent as is, or anything else, sent as JSON. Throwing sends a 500 with the error's message. */
  run(ctx: RouteContext<Body, Query, Params, AskerOf<A>>): unknown;
}

/** Any route, as the registry holds them. */
export type AnyRoute = ApiRoute<any, any, any, any>;

/**
 * Declares a route, typing `run`'s body, query and params from their schemas, and its `user` from `access`: there's one on
 * every route but a public one (left out, access is never public, so "court" stands in for the method's default).
 */
export function route<Body = undefined, Query = undefined, Params = Record<string, string>, A extends Access = "court">(
  r: ApiRoute<Body, Query, Params, A>,
): AnyRoute {
  return r;
}

/** Whether A and B are the same type: each assignable to the other, with the same top-level keys (nested ones aren't compared key by key). */
type Same<A, B> = [A, keyof A] extends [B, keyof B] ? ([B, keyof B] extends [A, keyof A] ? true : false) : false;

/**
 * A body schema held to its request type in api.ts (`takes<TaskEditRequest>()(z.object(...))`): unless the schema's input
 * and that type are each assignable to the other with the same top-level keys (see Same), it fails typecheck, so neither
 * drifts from the other.
 */
export const takes =
  <Request>() =>
  <S extends z.ZodType>(schema: S & (Same<z.input<S>, Request> extends true ? unknown : { "doesn't take": Request })): S =>
    schema;

/** Whether YYYY-MM-DD names a day that exists (Date.parse lets 2026-02-31 through, as March 3). */
function isRealDate(text: string): boolean {
  const [year, month, day] = text.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day!));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month! - 1 && date.getUTCDate() === day;
}

/** Query-string parameters routes share. */
export const param = {
  /** A page size: at most `max`, `fallback` when not given. */
  limit: (max: number, fallback: number) => z.coerce.number().int().min(1).max(max).default(fallback),
  /** A day, YYYY-MM-DD (in Herald's time zone, where it matters). */
  date: () =>
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "must be a date, YYYY-MM-DD")
      .refine(isRealDate, "must be a real date")
      .optional(),
  /** `true` or `false`. */
  flag: () =>
    z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
};

/** Path params routes share, each failing with what it should be (the 400's message). */
export const pathParam = {
  /** A Discord id (a user's, a server's). */
  discordId: (what: string) => z.string().refine(isDiscordId, `That isn't a Discord ${what} id.`),
  /** A row's numeric id (a decree's, a Studio session's, a note's), as a number. */
  rowId: (what: string) =>
    z
      .string()
      .regex(/^\d{1,15}$/, `That isn't ${what}'s id.`)
      .transform(Number),
};

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(data, { status, headers });
}

export function apiError(
  error: string,
  status: number,
  extra: Omit<ApiError, "error"> = {},
  headers: Record<string, string> = {},
): Response {
  return json({ error, ...extra } satisfies ApiError, status, headers);
}

/**
 * A response that streams newline-delimited JSON: `work` emits events (one line each) until it's done, then the response
 * ends; `ping`, if given, goes out every `pingMs` (the event stream's heartbeat, by default) meanwhile, so proxies don't cut
 * it off. The signal `work` gets aborts when the client goes away (or `stop` does), so it can stop early. `alive`, if given,
 * is asked before each ping: once it says no (whoever asked is signed out), the work is stopped as `stop` would.
 */
export function ndjson<Event>(
  request: Request,
  work: (emit: (event: Event) => void, signal: AbortSignal) => Promise<void>,
  { ping, pingMs = HEARTBEAT_MS, stop, alive }: { ping?: Event; pingMs?: number; stop?: AbortSignal; alive?: () => boolean } = {},
): Response {
  const gone = new AbortController();
  const ended = new AbortController();
  const signal = AbortSignal.any([request.signal, gone.signal, ended.signal, ...(stop ? [stop] : [])]);
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit = (event: Event) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
      };
      const beat = (ping: Event) => {
        if (alive && !alive()) ended.abort();
        else emit(ping);
      };
      const pinging = ping === undefined ? undefined : setInterval(() => beat(ping), pingMs);
      try {
        await work(emit, signal);
      } catch (err) {
        log.error(`streaming ${new URL(request.url).pathname} failed`, err);
      } finally {
        clearInterval(pinging);
        // Ends the response, unless the client has already gone (stopped by `stop`, it's still there to be told).
        if (!gone.signal.aborted && !request.signal.aborted) controller.close();
      }
    },
    cancel: () => gone.abort(),
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store" } });
}

/** A 302 to `to` (a page of this site, or Discord), setting these cookies. */
export function redirect(to: string, cookies: string[] = []): Response {
  const headers = new Headers({ location: to });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(null, { status: 302, headers });
}

type Handler = (req: BunRequest, server: Server<undefined>) => Promise<Response>;

/**
 * The inputs a route may validate, in the order they're checked: how each is read from the request, and what its 400 says
 * when it fails (a path param says what it should be; the issues list the rest).
 */
type Input = "params" | "body" | "query";
const NOT_JSON = Symbol("not JSON");
const INPUTS: Record<Input, { read: (req: BunRequest) => Promise<unknown>; refusal: (error: z.ZodError) => string }> = {
  // pathParam's own messages are whole sentences; any other issue (a length, say) goes under the param's name.
  params: {
    read: async (req) => req.params,
    refusal: ({ issues: [first] }) => (/^[A-Z]/.test(first!.message) ? first!.message : `The path isn't valid: ${fieldIssue(first!)}.`),
  },
  body: { read: (req) => req.json().catch(() => NOT_JSON), refusal: (error) => `The body isn't valid: ${issueList(error)}` },
  query: {
    read: async (req) => Object.fromEntries(new URL(req.url).searchParams),
    refusal: (error) => `The query isn't valid: ${issueList(error)}`,
  },
};

/** The issues as one sentence, each under its field's name, the first for each ("days: must be at least 1; to: required."). */
function issueList(error: z.ZodError): string {
  const byField = new Map<string, string>();
  for (const i of error.issues) {
    const field = i.path.join(".");
    if (!byField.has(field)) byField.set(field, fieldIssue(i));
  }
  const text = [...byField.values()].join("; ");
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

/** An issue under its field's name ("days: must be at least 1"), or as it is if it's about the whole input. */
function fieldIssue(i: z.core.$ZodIssue): string {
  return i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message;
}

/** How a value is named in a plain issue: an int is a whole number, a record an object. */
const KIND: Record<string, string> = { int: "a whole number", object: "an object", record: "an object", array: "a list" };

/**
 * Zod's own wording for the common issues, made plain for the panel ("must be at least 1" for "Too small: expected number
 * to be >=1"); a value missing from `raw` is "required" (coerced, it would read as NaN). A schema's own message (a refine's,
 * a regex's) wins over this; undefined keeps zod's.
 */
function plainIssue(raw: unknown): z.core.$ZodErrorMap {
  return (issue) => {
    if (valueAt(raw, issue.path ?? []) === undefined) return "required";
    switch (issue.code) {
      case "invalid_type":
        return `must be ${KIND[issue.expected] ?? `a ${issue.expected}`}`;
      case "too_small":
        return bound("least", issue.origin, Number(issue.minimum), issue.inclusive);
      case "too_big":
        return bound("most", issue.origin, Number(issue.maximum), issue.inclusive);
      case "invalid_value":
        return issue.values.length === 1
          ? `must be ${JSON.stringify(issue.values[0])}`
          : `must be one of ${issue.values.map((v) => JSON.stringify(v)).join(", ")}`;
      default:
        return undefined;
    }
  };
}

/** "must be at least 1", "must be at most 200 characters", "can't be empty"; undefined for a bound on anything else. */
function bound(side: "least" | "most", origin: string, limit: number, inclusive = true): string | undefined {
  const unit = { string: "character", array: "item" }[origin];
  if (unit === undefined && origin !== "number") return undefined;
  if (side === "least" && limit === 1 && unit) return "can't be empty";
  if (!inclusive) return `must be ${side === "least" ? "more" : "less"} than ${limit}`;
  return `must be at ${side} ${limit}${unit ? ` ${unit}${limit === 1 ? "" : "s"}` : ""}`;
}

/** What `raw` holds at `path`, or undefined. */
function valueAt(raw: unknown, path: PropertyKey[]): unknown {
  let at = raw;
  for (const key of path) at = at !== null && typeof at === "object" ? (at as Record<PropertyKey, unknown>)[key] : undefined;
  return at;
}

/** Turns routes into Bun.serve's `routes`, each behind the session and content-type checks, input validation and error mapping. */
export function buildRoutes(routes: AnyRoute[], services: AdminServices): Record<string, Partial<Record<Method, Handler>>> {
  const table: Record<string, Partial<Record<Method, Handler>>> = {};
  for (const r of routes) {
    const methods = table[r.path] ?? {};
    if (methods[r.method]) throw new Error(`Two admin routes for ${r.method} ${r.path}`);
    table[r.path] = { ...methods, [r.method]: handler(r, services) };
  }
  return table;
}

function handler(r: AnyRoute, services: AdminServices): Handler {
  return async (req, server) => {
    const checked = services.auth.check(req, r);
    if (!checked.ok) return apiError(checked.error, checked.status);
    if (r.timeout !== undefined) server.timeout(req, r.timeout);
    try {
      const inputs = await readInputs(r, req);
      if (!inputs.ok) return inputs.response;
      const { params = req.params, body, query } = inputs.value;
      // checked.user is null only on a public route, as AskerOf types it for `run`.
      const result = await r.run({ ...services, req, server, user: checked.user, params, body, query });
      return result instanceof Response ? result : json(result);
    } catch (err) {
      log.error(`${r.method} ${r.path} failed`, err);
      return apiError(errorMessage(err), 500);
    }
  };
}

type Inputs = { ok: true; value: Partial<Record<Input, unknown>> } | { ok: false; response: Response };

/** The inputs `r` declares schemas for, validated, or the 400 response explaining what's wrong. */
async function readInputs(r: AnyRoute, req: BunRequest): Promise<Inputs> {
  const value: Partial<Record<Input, unknown>> = {};
  for (const input of Object.keys(INPUTS) as Input[]) {
    const schema: z.ZodType | undefined = r[input];
    if (!schema) continue;
    const raw = await INPUTS[input].read(req);
    if (raw === NOT_JSON) return { ok: false, response: apiError("The body isn't valid JSON.", 400) };
    const parsed = schema.safeParse(raw, { error: plainIssue(raw) });
    if (!parsed.success) {
      return { ok: false, response: apiError(INPUTS[input].refusal(parsed.error), 400, { issues: issuesOf(parsed.error) }) };
    }
    value[input] = parsed.data;
  }
  return { ok: true, value };
}

function issuesOf(error: z.ZodError): NonNullable<ApiError["issues"]> {
  return error.issues.map((i) => ({ path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)), message: i.message }));
}
