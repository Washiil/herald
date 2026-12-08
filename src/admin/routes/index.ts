import type { ApiRoute } from "../registry.ts";
import { eventRoutes } from "./events.ts";
import { healthRoutes } from "./health.ts";
import { sessionRoutes } from "./session.ts";

/** Every admin API route. A new topic is a module in this folder, spread in here. */
export const ROUTES: ApiRoute<any>[] = [...sessionRoutes, ...healthRoutes, ...eventRoutes];
