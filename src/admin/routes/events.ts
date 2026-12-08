import { route } from "../registry.ts";

/** The live event stream. A stream outlives the request that opened it, so it re-checks its session at every heartbeat. */
export const eventRoutes = [
  route({
    method: "GET",
    path: "/api/events",
    timeout: 0, // a stream stays open far longer than Bun's idle timeout
    run: ({ hub, auth, req }) => hub.stream(req, () => auth.sessionUser(req) !== null), // ends once logged out, expired or dismissed
  }),
];
