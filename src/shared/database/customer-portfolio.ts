import type { Database } from "./create-database.js";

export type PortfolioTransaction = Parameters<
  Parameters<Database["$transaction"]>[0]
>[0];

// One key for every write path that can change which seller owns a customer.
const PORTFOLIO_LOCK_KEY = 7_204_113_001;

// Takes the transaction-scoped lock that serializes seller registration with
// the synchronization write. It is released on commit or rollback. A row lock
// cannot protect a customer that is not inserted yet, so this one is not tied
// to any row.
export async function lockCustomerPortfolio(
  transaction: PortfolioTransaction,
): Promise<void> {
  await transaction.$executeRaw`
    SELECT pg_advisory_xact_lock(${PORTFOLIO_LOCK_KEY}::bigint)`;
}

// Links each stored customer to the SELLER account whose ERP seller name is
// exactly the customer's (case, accents and spaces included) and clears the
// link when no such account exists. Only links that differ are written. With a
// name, only the customers carrying that exact name are considered.
export async function reconcileCustomerPortfolio(
  transaction: PortfolioTransaction,
  erpSellerName: string | null = null,
): Promise<void> {
  await transaction.$executeRaw`
    UPDATE "customers" AS c
    SET "seller_id" = wanted."seller_id", "updated_at" = CURRENT_TIMESTAMP
    FROM (
      SELECT k."id", (
        SELECT u."id" FROM "users" AS u
        WHERE u."role" = 'SELLER'
          AND u."erp_seller_name" ~ '\\S'
          AND u."erp_seller_name" = k."erp_seller_name"
      ) AS "seller_id"
      FROM "customers" AS k
      WHERE ${erpSellerName}::text IS NULL
        OR k."erp_seller_name" = ${erpSellerName}::text
    ) AS wanted
    WHERE c."id" = wanted."id"
      AND c."seller_id" IS DISTINCT FROM wanted."seller_id"`;
}
