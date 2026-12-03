import { describe, expect, it, vi } from "vitest";

import {
  lockCustomerPortfolio,
  lockCustomerPortfolioWithin,
  PortfolioLockTimeoutError,
  reconcileCustomerPortfolio,
  type PortfolioTransaction,
} from "./customer-portfolio.js";

// Only the database transaction is faked: it records the tagged-template
// statements the real functions send. It can report a previous lock_timeout and
// make the lock acquisition fail.
function fakeTransaction({
  previousLockTimeout = "0",
  lockError,
}: { previousLockTimeout?: string; lockError?: Error } = {}) {
  const executeRaw = vi.fn((strings: TemplateStringsArray, ..._v: unknown[]) =>
    lockError && strings.join("?").includes("pg_advisory_xact_lock")
      ? Promise.reject(lockError)
      : Promise.resolve(0),
  );
  const queryRaw = vi.fn((_strings: TemplateStringsArray) =>
    Promise.resolve([{ previous: previousLockTimeout }]),
  );
  const transaction = {
    $executeRaw: executeRaw,
    $queryRaw: queryRaw,
  } as unknown as PortfolioTransaction;
  return { transaction, executeRaw, queryRaw };
}

// The shape Prisma gives a raw query that PostgreSQL rejected.
function rawQueryError(sqlState: string) {
  return Object.assign(new Error("Raw query failed."), {
    code: "P2010",
    meta: { driverAdapterError: { cause: { originalCode: sqlState } } },
  });
}

function statement(call: unknown[] | undefined) {
  const [strings, ...values] = call ?? [];
  return {
    text: (strings as readonly string[]).join("?"),
    values,
  };
}

describe("customer portfolio statements", () => {
  it("asks for the transaction-scoped advisory lock with one fixed key", async () => {
    const first = fakeTransaction();
    const second = fakeTransaction();

    await lockCustomerPortfolio(first.transaction);
    await lockCustomerPortfolio(second.transaction);

    expect(first.executeRaw).toHaveBeenCalledTimes(1);
    const sent = statement(first.executeRaw.mock.calls[0]);
    expect(sent.text).toContain("pg_advisory_xact_lock");
    expect(sent.values).toHaveLength(1);
    expect(sent.values).toEqual(
      statement(second.executeRaw.mock.calls[0]).values,
    );
  });

  it("bounds only the acquisition of the same lock and restores the previous timeout", async () => {
    const unbounded = fakeTransaction();
    const bounded = fakeTransaction({ previousLockTimeout: "750ms" });

    await lockCustomerPortfolio(unbounded.transaction);
    await lockCustomerPortfolioWithin(bounded.transaction, 2_000);

    expect(statement(bounded.queryRaw.mock.calls[0]).text).toContain(
      "current_setting('lock_timeout')",
    );
    expect(bounded.executeRaw).toHaveBeenCalledTimes(3);
    const [limit, lock, restore] = bounded.executeRaw.mock.calls.map(statement);
    expect(limit?.text).toContain("set_config('lock_timeout'");
    expect(limit?.values).toEqual(["2000ms"]);
    expect(lock).toEqual(statement(unbounded.executeRaw.mock.calls[0]));
    expect(restore?.text).toContain("set_config('lock_timeout'");
    expect(restore?.values).toEqual(["750ms"]);
  });

  it("reports a lock wait timeout and sends nothing else to the aborted transaction", async () => {
    const { transaction, executeRaw } = fakeTransaction({
      lockError: rawQueryError("55P03"),
    });

    await expect(
      lockCustomerPortfolioWithin(transaction, 2_000),
    ).rejects.toBeInstanceOf(PortfolioLockTimeoutError);
    // The limit and the failed lock; no restore.
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["a raw query error with another SQLSTATE", rawQueryError("57014")],
    ["a generic error", new Error("Connection lost.")],
  ])("propagates %s from the acquisition unchanged", async (_case, error) => {
    const { transaction, executeRaw } = fakeTransaction({ lockError: error });

    await expect(lockCustomerPortfolioWithin(transaction, 2_000)).rejects.toBe(
      error,
    );
    expect(executeRaw).toHaveBeenCalledTimes(2);
  });

  it("reconciles every customer when no seller name is given", async () => {
    const { transaction, executeRaw } = fakeTransaction();

    await reconcileCustomerPortfolio(transaction);

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(statement(executeRaw.mock.calls[0]).values).toEqual([null, null]);
  });

  it("limits the reconciliation to the exact seller name, trailing space included", async () => {
    const { transaction, executeRaw } = fakeTransaction();

    await reconcileCustomerPortfolio(transaction, "Ana Souza ");

    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(statement(executeRaw.mock.calls[0]).values).toEqual([
      "Ana Souza ",
      "Ana Souza ",
    ]);
  });
});
