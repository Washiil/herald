import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import type { SessionResponse, SessionUser } from "../api.ts";
import { clientAddress, type Identity } from "../auth.ts";
import { apiError, json, route } from "../registry.ts";
import { nameOf } from "../views.ts";

const signedIn = (user: SessionUser): SessionResponse => ({ authenticated: true, user });

/** The monarch as the token login shows them: a token comes with no Discord profile, so there's no avatar. */
const monarchIdentity = (herald: Herald): Identity => ({
  id: herald.monarchId,
  name: nameOf(herald, herald.monarchId) ?? "the monarch",
  avatar: null,
});

/** Signing in and out of the panel. */
export const sessionRoutes = [
  route({
    method: "POST",
    path: "/api/login",
    access: "public",
    body: z.object({ token: z.string() }),
    run: ({ auth, herald, req, server, body }) => {
      const result = auth.login(body.token, clientAddress(req, server));
      if (result.ok) {
        const monarch = monarchIdentity(herald); // the token is the monarch's
        return json(signedIn({ ...monarch, role: "monarch" }), 200, { "set-cookie": auth.signIn(monarch, req) });
      }
      if (result.retryAfterSeconds === undefined) return apiError("Wrong token.", 401);
      const wait = String(result.retryAfterSeconds);
      return apiError(`Too many failed logins; try again in ${wait}s.`, 429, {}, { "retry-after": wait });
    },
  }),
  route({
    method: "POST",
    path: "/api/logout",
    access: "court", // anyone signed in may sign out, though it's a POST
    run: ({ auth, req }) => json({ ok: true }, 200, { "set-cookie": auth.logout(req) }),
  }),
  /** Lets the panel ask who it's signed in as (without a session, it's a 401 like every route). */
  route({ method: "GET", path: "/api/session", run: ({ user }) => signedIn(user!) }),
];
