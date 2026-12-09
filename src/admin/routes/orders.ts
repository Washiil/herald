import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import type { OrderRow } from "../../db/index.ts";
import { invalidOrderName, ORDER_TIMEOUT_MS } from "../../orders/index.ts";
import type { OrderCastResponse, OrderDetail, OrdersResponse } from "../api.ts";
import { castFromPanel } from "../cast.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { apiError, route } from "../registry.ts";
import { orderSummaries } from "../views.ts";

/** An order with its code and owner. */
const detail = (herald: Herald, row: OrderRow): OrderDetail => ({ ...orderSummaries(herald, [row])[0]!, code: row.code });

/** What an order says it does, shown in the orders list. */
const description = z.string().trim().min(1).max(200);

/** What a new order is made from: its name is checked by createOrder, as the bot checks it. */
export const newOrder = z.object({ name: z.string().trim().toLowerCase(), description, code: codeSchema });

/**
 * Saves a new order of the monarch's under `name`, as save_order would: the name one an order may have, the code checked
 * like any order's. Refused if an order already has that name (changing one is PUT /api/orders/:name). The saved order,
 * or the refusal.
 */
export function createOrder(herald: Herald, { name, description, code }: z.infer<typeof newOrder>): OrderDetail | Response {
  const problem = invalidOrderName(name);
  if (problem) return apiError(problem, 400);
  if (herald.store.getOrder(name))
    return apiError(`There's already an order called "${name}": open it to change it, or pick another name.`, 409);
  const refused = codeRefusal(code);
  if (refused) return refused;
  herald.store.saveOrder({ name, description, code, ownerId: null });
  return detail(herald, herald.store.getOrder(name)!);
}

/**
 * Replaces order `name`'s code (and description, if given). It keeps its owner: a courtier's order edited here still
 * runs with courtier limits. The saved order, or the refusal.
 */
export function updateOrder(herald: Herald, name: string, change: { code: string; description?: string }): OrderDetail | Response {
  const { store } = herald;
  const order = store.getOrder(name);
  if (!order) return apiError("No such order.", 404);
  const refused = codeRefusal(change.code);
  if (refused) return refused;
  store.saveOrder({ name: order.name, description: change.description ?? order.description, code: change.code, ownerId: order.owner_id });
  return detail(herald, store.getOrder(order.name)!);
}

/** Saved orders: made, changed and cast once from the panel. */
export const orderRoutes = [
  route({
    method: "GET",
    path: "/api/orders",
    run: ({ herald }): OrdersResponse => orderSummaries(herald, herald.store.orders()),
  }),
  route({
    method: "POST",
    path: "/api/orders",
    access: "monarch",
    body: newOrder,
    run: ({ herald, body }) => createOrder(herald, body),
  }),
  route({
    method: "GET",
    path: "/api/orders/:name",
    run: ({ herald, params }): OrderDetail | Response => {
      const row = herald.store.getOrder(params.name!);
      return row ? detail(herald, row) : apiError("No such order.", 404);
    },
  }),
  route({
    method: "PUT",
    path: "/api/orders/:name",
    body: z.object({ code: codeSchema, description: description.optional() }),
    run: ({ herald, params, body }) => updateOrder(herald, params.name!, body),
  }),
  route({
    method: "POST",
    path: "/api/orders/:name/cast",
    access: "monarch",
    // As long as an order may run, and a little more for its bookkeeping.
    timeout: ORDER_TIMEOUT_MS / 1000 + 30,
    body: z.object({ args: z.string().max(2000), guildId: z.string().max(64).optional() }),
    run: async ({ herald, params, body }): Promise<OrderCastResponse | Response> => {
      const order = herald.store.getOrder(params.name!);
      if (!order) return apiError("No such order.", 404);
      const guild = body.guildId === undefined ? herald.homeGuild() : herald.client.guilds.cache.get(body.guildId);
      if (body.guildId !== undefined && !guild) return apiError("Herald isn't in that server.", 400);
      return castFromPanel(herald, order, body.args.trim(), guild ?? null);
    },
  }),
];
