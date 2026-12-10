import type { BunRequest, Server } from "bun";
import { z } from "zod";
import type { Herald } from "../bot/herald.ts";
import { errorMessage } from "../util/errors.ts";
import { logger } from "../util/log.ts";
import type { SqlRunner } from "./ai/sql.ts";
import type { ApiError, SessionUser } from "./api.ts";
import type { Access, Auth } from "./auth.ts";
import type { EventHub } from "./events.ts";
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

/** What a route's `run` gets: the services, the request, who is asking, its path params, and its validated body and query. */
export interface RouteContext<Body, Query> extends AdminServices {
  req: BunRequest;
  server: Server<undefined>;
  /** Who is asking: the session's user, or null on a public route. */
  user: SessionUser | null;
  params: Record<string, string>;
  body: Body;
  query: Query;
}

/** One API endpoint. */
export interface ApiRoute<Body = undefined, Query = undefined> {
  method: Method;
  /** A Bun route path, e.g. "/api/tasks/:id". */
  path: string;
  /** Validates the JSON body; `run` gets the parsed value. A body that fails gets a 400 listing the issues. */
  body?: z.ZodType<Body>;
  /** Validates the query string (each parameter as a string, see `param`), likewise. */
  query?: z.ZodType<Query>;
  /**
   * Who may call it: "public" (no session; only login), "court" (the monarch or any courtier) or "monarch". Left out, a
   * read is "court" and anything that changes something is "monarch", so a new mutation is closed to courtiers until it opts out.
   */
  access?: Access;
  /** Seconds the request may sit idle before Bun drops it (its default is 10): longer for slow work, 0 for never (a stream). */
  timeout?: number;
  /** Returns a Response, sent as is, or anything else, sent as JSON. Throwing sends a 500 with the error's message. */
  run(ctx: RouteContext<Body, Query>): unknown;
}

/** Declares a route, typing `run`'s body and query from their schemas. */
export function route<Body = undefined, Query = undefined>(r: ApiRoute<Body, Query>): ApiRoute<any, any> {
  return r;
}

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
      .regex(/^\d{4}-\d{2}-\d{2}$/, "a date, YYYY-MM-DD")
      .refine(isRealDate, "not a real date")
      .optional(),
  /** `true` or `false`. */
  flag: () =>
    z
      .enum(["true", "false"])
      .transform((v) => v === "true")
      .optional(),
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

/** How often a streaming response says it's alive, so proxies don't cut it off while there's nothing else to send. */
const PING_MS = 15_000;

/**
 * A response that streams newline-delimited JSON: `work` emits events (one line each) until it's done, then the response
 * ends; `ping`, if given, goes out every `pingMs` (15 seconds) meanwhile. The signal `work` gets aborts when the client goes away (or
 * `stop` does), so it can stop early. `alive`, if given, is asked before each ping: once it says no (whoever asked is signed
 * out), the work is stopped as `stop` would.
 */
export function ndjson<Event>(
  request: Request,
  work: (emit: (event: Event) => void, signal: AbortSignal) => Promise<void>,
  { ping, pingMs = PING_MS, stop, alive }: { ping?: Event; pingMs?: number; stop?: AbortSignal; alive?: () => boolean } = {},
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

/** The inputs a route may validate, and how each is read from the request. */
type Input = "body" | "query";
const NOT_JSON = Symbol("not JSON");
const INPUTS: Record<Input, (req: Request) => Promise<unknown>> = {
  body: (req) => req.json().catch(() => NOT_JSON),
  query: async (req) => Object.fromEntries(new URL(req.url).searchParams),
};

/** Turns routes into Bun.serve's `routes`, each behind the session and content-type checks, input validation and error mapping. */
export function buildRoutes(routes: ApiRoute<any, any>[], services: AdminServices): Record<string, Partial<Record<Method, Handler>>> {
  const table: Record<string, Partial<Record<Method, Handler>>> = {};
  for (const r of routes) {
    const methods = table[r.path] ?? {};
    if (methods[r.method]) throw new Error(`Two admin routes for ${r.method} ${r.path}`);
    table[r.path] = { ...methods, [r.method]: handler(r, services) };
  }
  return table;
}

function handler(r: ApiRoute<any, any>, services: AdminServices): Handler {
  return async (req, server) => {
    const checked = services.auth.check(req, r);
    if (!checked.ok) return apiError(checked.error, checked.status);
    if (r.timeout !== undefined) server.timeout(req, r.timeout);
    try {
      const inputs = await readInputs(r, req);
      if (!inputs.ok) return inputs.response;
      const { body, query } = inputs.value;
      const result = await r.run({ ...services, req, server, user: checked.user, params: req.params, body, query });
      return result instanceof Response ? result : json(result);
    } catch (err) {
      log.error(`${r.method} ${r.path} failed`, err);
      return apiError(errorMessage(err), 500);
    }
  };
}

type Inputs = { ok: true; value: Partial<Record<Input, unknown>> } | { ok: false; response: Response };

/** The inputs `r` declares schemas for, validated, or the 400 response explaining what's wrong. */
async function readInputs(r: ApiRoute<any, any>, req: Request): Promise<Inputs> {
  const value: Partial<Record<Input, unknown>> = {};
  for (const input of Object.keys(INPUTS) as Input[]) {
    const schema: z.ZodType | undefined = r[input];
    if (!schema) continue;
    const raw = await INPUTS[input](req);
    if (raw === NOT_JSON) return { ok: false, response: apiError("The body isn't valid JSON.", 400) };
    const parsed = schema.safeParse(raw);
    if (!parsed.success) return { ok: false, response: apiError(`The ${input} isn't valid.`, 400, { issues: issuesOf(parsed.error) }) };
    value[input] = parsed.data;
  }
  return { ok: true, value };
}

function issuesOf(error: z.ZodError): NonNullable<ApiError["issues"]> {
  return error.issues.map((i) => ({ path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)), message: i.message }));
}
