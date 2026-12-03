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

// The bounded acquisition gave up; the transaction that asked for it is
// aborted and must roll back.
export class PortfolioLockTimeoutError extends Error {}

// PostgreSQL lock_not_available (55P03), as the Prisma driver adapter reports a
// failed raw query.
function isLockTimeout(error: unknown): boolean {
  if (
    !(error instanceof Error) ||
    !("code" in error) ||
    error.code !== "P2010" ||
    !("meta" in error)
  ) {
    return false;
  }
  const meta = error.meta as
    { driverAdapterError?: { cause?: { originalCode?: unknown } } } | undefined;
  return meta?.driverAdapterError?.cause?.originalCode === "55P03";
}

// Same lock, but waits at most `timeoutMs`. The limit applies only to this
// acquisition: the previous lock_timeout is restored once the lock is taken,
// and a rollback discards the local setting otherwise.
export async function lockCustomerPortfolioWithin(
  transaction: PortfolioTransaction,
  timeoutMs: number,
): Promise<void> {
  const [setting] = await transaction.$queryRaw<{ previous: string }[]>`
    SELECT current_setting('lock_timeout') AS previous`;
  if (!setting) {
    throw new Error("Could not read the current lock timeout.");
  }
  await transaction.$executeRaw`
    SELECT set_config('lock_timeout', ${`${String(timeoutMs)}ms`}, true)`;
  try {
    await lockCustomerPortfolio(transaction);
  } catch (error) {
    if (isLockTimeout(error)) {
      throw new PortfolioLockTimeoutError();
    }
    throw error;
  }
  await transaction.$executeRaw`
    SELECT set_config('lock_timeout', ${setting.previous}, true)`;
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
