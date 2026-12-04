import { getAvailableCreditCents } from "../../shared/credit/available-credit.js";
import type { CreditReceivable } from "../../shared/credit/available-credit.js";
import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
import { calendarDate, daysOverdue } from "./customer-dates.js";
import { SEARCH_RULES } from "./customers.schemas.js";
import type { CustomerCard, CustomerSummary } from "./customers.schemas.js";

// Which customers a request may reach: every one, or one seller's portfolio.
export type CustomerScope = "all" | { sellerId: string };

export type CustomerReader = Pick<RequestIdentity, "id" | "role">;

export interface SearchCriteria {
  // Plain text, compared with the name and the customer code.
  text: string;
  // Null when the query has too few digits to be compared with CNPJs.
  cnpjDigits: string | null;
}

export interface CardReceivable extends CreditReceivable {
  erpId: number;
  installment: string;
  dueDate: Date;
}

export interface StoredCustomer extends CustomerSummary {
  erpSellerName: string | null;
  creditLimitCents: number;
  // Only the unpaid ones.
  receivables: CardReceivable[];
}

export interface CustomersRepository {
  // The scope is applied before the limit.
  searchCustomers: (
    scope: CustomerScope,
    criteria: SearchCriteria,
    limit: number,
  ) => Promise<CustomerSummary[]>;
  // Null when the customer does not exist or is outside the scope.
  findCustomer: (
    scope: CustomerScope,
    customerId: string,
  ) => Promise<StoredCustomer | null>;
}

// The one answer for a customer that is missing or outside the scope, so the
// two can never be told apart.
function notFound(): HttpProblem {
  return new HttpProblem(
    404,
    "Not Found",
    "The requested resource was not found.",
  );
}

// RN-08: only a seller is limited to a portfolio. The route guard keeps every
// role other than SELLER, MANAGER and FINANCE out.
function scopeFor(reader: CustomerReader): CustomerScope {
  return reader.role === "SELLER" ? { sellerId: reader.id } : "all";
}

// Stored CNPJs hold digits only, so the punctuation of the query is dropped.
function cnpjDigitsOf(text: string): string | null {
  const digits = text.replace(/\D/g, "");
  return digits.length >= SEARCH_RULES.minCnpjDigits ? digits : null;
}

// RN-02. Credit never blocks here: it is checked when the order is sent.
function newOrderFor(
  reader: CustomerReader,
  status: CustomerSummary["status"],
): CustomerCard["newOrder"] {
  if (reader.role === "FINANCE") {
    return { allowed: false, reason: "role-cannot-order" };
  }
  if (status !== "ACTIVE") {
    return { allowed: false, reason: "customer-not-active" };
  }
  return { allowed: true, reason: null };
}

function toCard(
  { creditLimitCents, receivables, ...customer }: StoredCustomer,
  reader: CustomerReader,
  now: Date,
): CustomerCard {
  let openCents = 0;
  let overdueCents = 0;
  const overdueReceivables: CustomerCard["overdueReceivables"] = [];
  for (const { erpId, installment, amountCents, dueDate } of receivables) {
    const days = daysOverdue(dueDate, now);
    if (days <= 0) {
      openCents += amountCents;
      continue;
    }
    overdueCents += amountCents;
    overdueReceivables.push({
      erpId,
      installment,
      amountCents,
      dueDate: calendarDate(dueDate),
      daysOverdue: days,
    });
  }
  overdueReceivables.sort(
    (a, b) => b.daysOverdue - a.daysOverdue || a.erpId - b.erpId,
  );
  return {
    ...customer,
    credit: {
      limitCents: creditLimitCents,
      openCents,
      overdueCents,
      availableCents: getAvailableCreditCents(creditLimitCents, receivables),
    },
    overdueReceivables,
    newOrder: newOrderFor(reader, customer.status),
    risk: null,
  };
}

export class CustomersService {
  constructor(
    private readonly repository: CustomersRepository,
    private readonly now: () => Date,
  ) {}

  // The text arrives already trimmed.
  async search(
    reader: CustomerReader,
    text: string,
  ): Promise<CustomerSummary[]> {
    if (text.length < SEARCH_RULES.minQueryLength) {
      return [];
    }
    return this.repository.searchCustomers(
      scopeFor(reader),
      { text, cnpjDigits: cnpjDigitsOf(text) },
      SEARCH_RULES.maxResults,
    );
  }

  // A customer outside the scope answers exactly like a missing one.
  async readCard(
    reader: CustomerReader,
    customerId: string,
  ): Promise<CustomerCard> {
    const customer = await this.repository.findCustomer(
      scopeFor(reader),
      customerId,
    );
    if (!customer) {
      throw notFound();
    }
    return toCard(customer, reader, this.now());
  }
}
