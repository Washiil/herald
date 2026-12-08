import { z } from "zod";
import type { SessionResponse } from "../api.ts";
import { apiError, json, route } from "../registry.ts";

const SIGNED_IN: SessionResponse = { authenticated: true };

/** Signing in and out of the panel. */
export const sessionRoutes = [
  route({
    method: "POST",
    path: "/api/login",
    public: true,
    body: z.object({ token: z.string() }),
    run: ({ auth, req, server, body }) => {
      const result = auth.login(body.token, req, server.requestIP(req)?.address ?? "unknown");
      if (result.ok) return json(SIGNED_IN, 200, { "set-cookie": result.cookie });
      if (result.retryAfterSeconds === undefined) return apiError("Wrong token.", 401);
      const wait = String(result.retryAfterSeconds);
      return apiError(`Too many failed logins; try again in ${wait}s.`, 429, {}, { "retry-after": wait });
    },
  }),
  route({
    method: "POST",
    path: "/api/logout",
    run: ({ auth, req }) => json({ ok: true }, 200, { "set-cookie": auth.logout(req) }),
  }),
  /** Lets the panel ask whether its cookie still holds a session (without one, it's a 401 like every route). */
  route({ method: "GET", path: "/api/session", run: () => SIGNED_IN }),
];
