import { z } from "zod";
import type { OrderDetail, OrdersResponse } from "../api.ts";
import { codeRefusal, codeSchema } from "../code.ts";
import { apiError, route } from "../registry.ts";
import { orderSummary } from "../views.ts";

/** Saved orders, and changing their code. */
export const orderRoutes = [
  route({
    method: "GET",
    path: "/api/orders",
    run: ({ herald }): OrdersResponse => herald.store.orders().map(orderSummary),
  }),
  route({
    method: "GET",
    path: "/api/orders/:name",
    run: ({ herald, params }): OrderDetail | Response => herald.store.getOrder(params.name!) ?? apiError("No such order.", 404),
  }),
  route({
    method: "PUT",
    path: "/api/orders/:name",
    body: z.object({ code: codeSchema, description: z.string().trim().min(1).max(200).optional() }),
    run: ({ herald: { store }, params, body }): OrderDetail | Response => {
      const order = store.getOrder(params.name!);
      if (!order) return apiError("No such order.", 404);
      const refused = codeRefusal(body.code);
      if (refused) return refused;
      // It keeps its owner: a courtier's order edited here still runs with courtier limits.
      store.saveOrder({ name: order.name, description: body.description ?? order.description, code: body.code, ownerId: order.owner_id });
      return store.getOrder(order.name)!;
    },
  }),
];
