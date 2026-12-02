import { describe, expect, it, vi } from "vitest";

import {
  lockCustomerPortfolio,
  reconcileCustomerPortfolio,
  type PortfolioTransaction,
} from "./customer-portfolio.js";

// Only the database transaction is faked: it records the tagged-template
// statements the real functions send.
function fakeTransaction() {
  const executeRaw = vi.fn((_strings: TemplateStringsArray, ..._v: unknown[]) =>
    Promise.resolve(0),
  );
  const transaction = {
    $executeRaw: executeRaw,
  } as unknown as PortfolioTransaction;
  return { transaction, executeRaw };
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
