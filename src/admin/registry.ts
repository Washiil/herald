import type { BunRequest, Server } from "bun";
import type { z } from "zod";
import type { Herald } from "../bot/herald.ts";
import { errorMessage } from "../util/errors.ts";
import { logger } from "../util/log.ts";
import type { ApiError } from "./api.ts";
import type { Auth } from "./auth.ts";
import type { EventHub } from "./events.ts";

const log = logger("admin");

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

/** What the panel's routes work with. Built once per server; the token stays inside `auth`. */
export interface AdminServices {
  herald: Herald;
  auth: Auth;
  hub: EventHub;
}

/** What a route's `run` gets: the services, the request, its path params and its validated body. */
export interface RouteContext<Body> extends AdminServices {
  req: BunRequest;
  server: Server<undefined>;
  params: Record<string, string>;
  body: Body;
}

/** One API endpoint. */
export interface ApiRoute<Body = undefined> {
  method: Method;
  /** A Bun route path, e.g. "/api/tasks/:id". */
  path: string;
  /** Validates the JSON body; `run` gets the parsed value. A body that fails gets a 400 listing the issues. */
  body?: z.ZodType<Body>;
  /** Reachable without a session. Only login is. */
  public?: boolean;
  /** Returns a Response, sent as is, or anything else, sent as JSON. Throwing sends a 500 with the error's message. */
  run(ctx: RouteContext<Body>): unknown;
}

/** Declares a route, typing `run`'s body from the schema. */
export function route<Body = undefined>(r: ApiRoute<Body>): ApiRoute<any> {
  return r;
}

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

type Handler = (req: BunRequest, server: Server<undefined>) => Promise<Response>;

/** Turns routes into Bun.serve's `routes`, each behind the session and content-type checks, body validation and error mapping. */
export function buildRoutes(routes: ApiRoute<any>[], services: AdminServices): Record<string, Partial<Record<Method, Handler>>> {
  const table: Record<string, Partial<Record<Method, Handler>>> = {};
  for (const r of routes) {
    const methods = table[r.path] ?? {};
    if (methods[r.method]) throw new Error(`Two admin routes for ${r.method} ${r.path}`);
    table[r.path] = { ...methods, [r.method]: handler(r, services) };
  }
  return table;
}

function handler(r: ApiRoute<any>, services: AdminServices): Handler {
  return async (req, server) => {
    const refusal = services.auth.check(req, r);
    if (refusal) return apiError(refusal.error, refusal.status);
    try {
      const body = r.body ? await parseBody(req, r.body) : { ok: true as const, value: undefined };
      if (!body.ok) return body.response;
      const result = await r.run({ ...services, req, server, params: req.params, body: body.value });
      return result instanceof Response ? result : json(result);
    } catch (err) {
      log.error(`${r.method} ${r.path} failed`, err);
      return apiError(errorMessage(err), 500);
    }
  };
}

type Parsed = { ok: true; value: unknown } | { ok: false; response: Response };

/** The request's JSON body checked against `schema`, or the 400 response explaining why it isn't valid. */
async function parseBody(req: Request, schema: z.ZodType): Promise<Parsed> {
  const raw = await req.json().catch(() => undefined);
  if (raw === undefined) return { ok: false, response: apiError("The body isn't valid JSON.", 400) };
  const parsed = schema.safeParse(raw);
  if (parsed.success) return { ok: true, value: parsed.data };
  const issues = parsed.error.issues.map((i) => ({ path: i.path.map((p) => (typeof p === "symbol" ? String(p) : p)), message: i.message }));
  return { ok: false, response: apiError("The body isn't valid.", 400, { issues }) };
}
