import { randomUUID } from "node:crypto";

import type { TestDatabase } from "./test-database.js";

// Written in SQL so that the empty seller assignment is checked by the database
// itself, independently of the generated client types.
export async function insertUnassignedOrder(
  database: TestDatabase["database"],
  customerId: string,
  updatedAt = new Date(),
) {
  const id = randomUUID();
  await database.$executeRaw`
    INSERT INTO "orders"
      ("id", "customer_id", "seller_id", "total_cents", "send_key", "updated_at")
    VALUES (${id}, ${customerId}, NULL, 0, ${randomUUID()}, ${updatedAt})`;
  return { id, totalCents: 0, updatedAt };
}
