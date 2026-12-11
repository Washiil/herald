import type { ApiRoute } from "../registry.ts";
import { aiRoutes } from "./ai.ts";
import { channelRoutes } from "./channels.ts";
import { codeRoutes } from "./code.ts";
import { decreeRoutes } from "./decrees.ts";
import { eventRoutes } from "./events.ts";
import { inboxRoutes } from "./inbox.ts";
import { logRoutes } from "./logs.ts";
import { overviewRoutes } from "./overview.ts";
import { serverRoutes } from "./server.ts";
import { sessionRoutes } from "./session.ts";
import { settingsRoutes } from "./settings.ts";
import { studioRoutes } from "./studio.ts";
import { taskRoutes } from "./tasks.ts";
import { usageRoutes } from "./usage.ts";
import { userRoutes } from "./users.ts";

/** Every admin API route. A new topic is a module in this folder, spread in here. */
export const ROUTES: ApiRoute<any, any>[] = [
  ...sessionRoutes,
  ...eventRoutes,
  ...overviewRoutes,
  ...usageRoutes,
  ...userRoutes,
  ...inboxRoutes,
  ...decreeRoutes,
  ...taskRoutes,
  ...studioRoutes,
  ...channelRoutes,
  ...settingsRoutes,
  ...logRoutes,
  ...codeRoutes,
  ...aiRoutes,
  ...serverRoutes,
];
