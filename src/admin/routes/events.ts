import { route } from "../registry.ts";

/** The live event stream. */
export const eventRoutes = [
  route({
    method: "GET",
    path: "/api/events",
    run: ({ hub, req, server }) => {
      server.timeout(req, 0); // a stream stays open far longer than Bun's idle timeout
      return hub.stream(req);
    },
  }),
];
