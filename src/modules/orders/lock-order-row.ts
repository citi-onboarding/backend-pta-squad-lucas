import type { Database } from "../../shared/database/create-database.js";

type Transaction = Parameters<Parameters<Database["$transaction"]>[0]>[0];

// Locks the order until the caller's transaction ends. Every writer of one order
// takes this same lock, so item saves and submission wait for each other.
export async function lockOrderRow(
  transaction: Transaction,
  orderId: string,
): Promise<void> {
  await transaction.$queryRaw`
    SELECT "id" FROM "orders" WHERE "id" = ${orderId} FOR UPDATE`;
}
