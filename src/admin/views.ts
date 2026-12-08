/** Turns rows into the shapes the API sends (see api.ts). */
import type { Herald } from "../bot/herald.ts";
import type { CommandRow, OrderRow, TaskRow } from "../db/index.ts";
import type { DecreeSummary, OrderSummary, Role, TaskSummary, UserSummary } from "./api.ts";
import type { UserFacts } from "./queries.ts";

/** Decrees without their code, with what each cost. */
export function decreeSummaries(herald: Herald, rows: CommandRow[]): DecreeSummary[] {
  const costs = herald.store.commandCosts(rows.map((r) => r.id));
  return rows.map(({ code: _code, ...row }) => ({ ...row, cost: costs.get(row.id) ?? 0 }));
}

/** Tasks without code or state, with whether each is running (and failing). */
export function taskSummaries(herald: Herald, rows: TaskRow[]): TaskSummary[] {
  const running = new Map(herald.tasks.list().map((t) => [t.id, t.failures ?? 0]));
  return rows.map(({ code: _code, state: _state, ...row }) => ({
    ...row,
    running: running.has(row.id),
    failures: running.get(row.id) ?? null,
  }));
}

export function orderSummary({ code: _code, ...order }: OrderRow): OrderSummary {
  return order;
}

/** The name to show for a user: their court name, else the one they last wrote to Herald with, else Discord's cached username. */
export function nameOf(herald: Herald, userId: string, facts?: Pick<UserFacts, "courtier_name" | "seen_name">): string | null {
  const known = facts ?? {
    courtier_name: herald.store.getCourtier(userId)?.name ?? null,
    seen_name: herald.store.inbound({ userId, limit: 1 })[0]?.user_name ?? null,
  };
  return known.courtier_name ?? known.seen_name ?? herald.client.users.cache.get(userId)?.username ?? null;
}

export function userSummary(herald: Herald, f: UserFacts): UserSummary {
  const role: Role = f.id === herald.monarchId ? "monarch" : f.courtier_name !== null ? "courtier" : "stranger";
  return {
    id: f.id,
    name: nameOf(herald, f.id, f),
    role,
    decrees: f.decrees,
    activeTasks: f.active_tasks,
    spend: f.spend,
    lastSeen: f.last_seen,
  };
}
