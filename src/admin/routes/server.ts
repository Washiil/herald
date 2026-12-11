import { DAY_MS } from "../../util/time.ts";
import type { GuildSummary, SessionUser } from "../api.ts";
import { decreeCounts, lastDays, usageIn } from "../queries.ts";
import { route } from "../registry.ts";
import { people, taskSummaries } from "../views.ts";

/** How many days "lately" is, for a server's spend at a glance. */
const WEEK_DAYS = 7;

/** A server's worker about whom the panel asks for (the panel's GET /api/me) and about itself (the host's Guilds page asks). */
export const serverRoutes = [
  /**
   * Who the panel is acting for here, named and pictured as this server names them: the session's own user, or the courtier
   * the monarch is viewing the panel as (the host forwards them, read only).
   */
  route({
    method: "GET",
    path: "/api/me",
    run: ({ herald, user }): SessionUser => {
      const { name, avatar } = people(herald)(user.id);
      return { ...user, name: name ?? user.name, avatar };
    },
  }),
  /** The server at a glance, for the monarch's Guilds page: its court, its tasks, its decrees and spend lately, its model. */
  route({
    method: "GET",
    path: "/api/summary",
    access: "monarch",
    run: ({ herald }): GuildSummary => {
      const { store } = herald;
      const tasks = taskSummaries(herald, store.activeTasks());
      return {
        courtiers: store.courtiers().length,
        tasks: {
          active: tasks.length,
          failing: tasks.filter((t) => t.running && t.failures).length,
          dormant: tasks.filter((t) => !t.running).length,
        },
        decrees: decreeCounts(store.db, { from: Date.now() - DAY_MS, to: Date.now() + 1 }),
        spend: { today: usageIn(store.db, lastDays(1)).cost, lastSevenDays: usageIn(store.db, lastDays(WEEK_DAYS)).cost },
        model: { model: herald.agent.claude.model, effort: herald.agent.claude.effort },
      };
    },
  }),
];
