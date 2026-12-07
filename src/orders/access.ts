import { ownerPermission, type Requester } from "../court/index.ts";
import type { OrderRow, Store } from "../db/index.ts";

/** Why `requester` may not replace or delete `order` (a courtier may change only their own), or null if they may. */
export function orderRefusal(order: OrderRow | null, requester: Requester): string | null {
  if (!order || ownerPermission(order.owner_id, requester) !== "not-yours") return null;
  const owner = order.owner_id ? "another courtier" : "the monarch";
  return `Order \`${order.name}\` belongs to ${owner}; a courtier may only change or delete their own orders.`;
}

/** Deletes order `name` if `requester` may, and says what happened. */
export function forgetOrder(store: Store, name: string, requester: Requester): string {
  const order = store.getOrder(name);
  if (!order) return `No order called \`${name.toLowerCase()}\`.`;
  const refused = orderRefusal(order, requester);
  if (refused) return refused;
  store.deleteOrder(order.name);
  return `Order \`${order.name}\` forgotten.`;
}
