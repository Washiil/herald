import type { OrderDetail, OrdersResponse } from "../api.ts";
import { apiError, route } from "../registry.ts";
import { orderSummary } from "../views.ts";

/** Saved orders. Read-only for now. */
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
];
