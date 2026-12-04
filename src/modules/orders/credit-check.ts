import { getAvailableCreditCents } from "../../shared/credit/available-credit.js";
import type { CreditReceivable } from "../../shared/credit/available-credit.js";
import type { ErpClient } from "../../shared/erp/erp-client.js";
import { readCurrentCredit } from "./orders.erp-credit.js";
import type {
  CreditCheck,
  CreditDecision,
  CreditSource,
} from "./orders.schemas.js";

export type CustomerStatus = "ACTIVE" | "BLOCKED" | "INACTIVE" | "PROSPECT";

// The customer status takes precedence over the amounts.
export function evaluateCredit({
  customerStatus,
  totalCents,
  availableCreditCents,
}: {
  customerStatus: CustomerStatus;
  totalCents: number;
  availableCreditCents: number;
}): CreditDecision {
  if (customerStatus !== "ACTIVE") {
    return { kind: "customer-not-active", customerStatus };
  }
  const excessCents = totalCents - availableCreditCents;
  return excessCents > 0
    ? { kind: "insufficient-credit", excessCents }
    : { kind: "allowed" };
}

interface CheckedOrder {
  customerErpId: string;
  totalCents: number;
}

// The synchronized copy of the customer, read together with the order.
export interface SynchronizedOrder extends CheckedOrder {
  customer: {
    status: CustomerStatus;
    creditLimitCents: number;
    receivables: CreditReceivable[];
  };
}

export type CreditCheckArguments =
  | [order: CheckedOrder, source: "erp"]
  | [order: SynchronizedOrder, source: CreditSource];

function decide(
  customerStatus: CustomerStatus,
  totalCents: number,
  availableCreditCents: number,
): CreditCheck {
  const decision = evaluateCredit({
    customerStatus,
    totalCents,
    availableCreditCents,
  });
  return decision.kind === "insufficient-credit"
    ? { ...decision, totalCents, availableCreditCents }
    : decision;
}

// Decides whether the order total can be sent, from the synchronized copy or
// from the current ERP data. It neither reads nor writes local state.
export function createCreditCheck(erp: ErpClient) {
  return async function checkCredit(
    ...[order, source]: CreditCheckArguments
  ): Promise<CreditCheck> {
    if (source === "cache") {
      const { status, creditLimitCents, receivables } = order.customer;
      return decide(
        status,
        order.totalCents,
        getAvailableCreditCents(creditLimitCents, receivables),
      );
    }
    const current = await readCurrentCredit(erp, order.customerErpId);
    if (!current) {
      return { kind: "unavailable" };
    }
    // Without an amount the status is not active, and it alone decides.
    return decide(
      current.customerStatus,
      order.totalCents,
      current.availableCreditCents ?? 0,
    );
  };
}
