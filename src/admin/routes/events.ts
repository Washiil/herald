import { route } from "../registry.ts";

/** The live event stream. */
export const eventRoutes = [
  route({
    method: "GET",
    path: "/api/events",
    timeout: 0, // a stream stays open far longer than Bun's idle timeout
    run: ({ hub, req }) => hub.stream(req),
  }),
];
