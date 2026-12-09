import { z } from "zod";
import type { Herald } from "../../bot/herald.ts";
import type { OrderRow } from "../../db/index.ts";
import type { OrderDetail, OrdersResponse } from "../api.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { apiError, route } from "../registry.ts";
import { orderSummaries } from "../views.ts";

/** An order with its code and owner. */
const detail = (herald: Herald, row: OrderRow): OrderDetail => ({ ...orderSummaries(herald, [row])[0]!, code: row.code });

/** Saved orders, and changing their code. */
export const orderRoutes = [
  route({
    method: "GET",
    path: "/api/orders",
    run: ({ herald }): OrdersResponse => orderSummaries(herald, herald.store.orders()),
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
    body: z.object({ code: codeSchema, description: z.string().trim().min(1).max(200).optional() }),
    run: ({ herald, params, body }): OrderDetail | Response => {
      const { store } = herald;
      const order = store.getOrder(params.name!);
      if (!order) return apiError("No such order.", 404);
      const refused = codeRefusal(body.code);
      if (refused) return refused;
      // It keeps its owner: a courtier's order edited here still runs with courtier limits.
      store.saveOrder({ name: order.name, description: body.description ?? order.description, code: body.code, ownerId: order.owner_id });
      return detail(herald, store.getOrder(order.name)!);
    },
  }),
];
