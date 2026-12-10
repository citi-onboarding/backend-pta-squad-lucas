import { getAvailableCreditCents } from "../../shared/credit/available-credit.js";
import type { CreditReceivable } from "../../shared/credit/available-credit.js";
import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
import { calendarDate, daysOverdue } from "./customer-dates.js";
import { NEW_ORDER_BLOCKS, SEARCH_RULES } from "./customers.schemas.js";
import type { CustomerCard, CustomerSummary } from "./customers.schemas.js";

// Which customers a request may reach: every one, or one seller's portfolio.
export type CustomerScope = "all" | { sellerId: string };

export type CustomerReader = Pick<RequestIdentity, "id" | "role">;

export interface SearchCriteria {
  // Plain text: part of the name, or the start of the customer code.
  text: string;
  // The start of the stored CNPJ digits. Null when the text is not made only
  // of digits and CNPJ punctuation, or has too few digits.
  cnpjPrefix: string | null;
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
  risk?:
    | (Omit<NonNullable<CustomerCard["risk"]>, "calculatedAt"> & {
        calculatedAt: Date;
      })
    | null;
  erpRefreshedAt: Date | null;
}

export interface CustomersRepository {
  // The scope is applied before the limit.
  searchCustomers: (
    scope: CustomerScope,
    // Null matches every customer of the scope.
    criteria: SearchCriteria | null,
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

// RN-08: only a seller is limited to a portfolio. Any other role is refused
// here too, so a looser route guard never opens every customer (D9).
function scopeFor(reader: CustomerReader): CustomerScope {
  switch (reader.role) {
    case "SELLER":
      return { sellerId: reader.id };
    case "MANAGER":
    case "FINANCE":
      return "all";
    default:
      throw new HttpProblem(
        403,
        "Forbidden",
        "The authenticated user cannot read customers.",
      );
  }
}

// Only digits and the CNPJ punctuation (. / - and spaces) can be a CNPJ. Any
// other character, as in a code or a name, keeps the text out of that rule.
const CNPJ_TEXT = /^[\d./\-\s]+$/;

// Stored CNPJs hold digits only, so the punctuation of the query is dropped.
function cnpjPrefixOf(text: string): string | null {
  if (!CNPJ_TEXT.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  return digits.length >= SEARCH_RULES.minQueryLength ? digits : null;
}

// RN-02. Credit never blocks here: it is checked when the order is sent.
function newOrderFor(
  reader: CustomerReader,
  status: CustomerSummary["status"],
): CustomerCard["newOrder"] {
  // The role comes first: finance cannot order, whatever the customer status.
  if (reader.role === "FINANCE") {
    return { allowed: false, reason: NEW_ORDER_BLOCKS.roleCannotOrder };
  }
  if (status !== "ACTIVE") {
    return { allowed: false, reason: NEW_ORDER_BLOCKS.customerNotActive };
  }
  return { allowed: true, reason: null };
}

// The due date decides, not the stored status. A receivable due today is open:
// it can still be paid today.
function splitByDueDate(receivables: CardReceivable[], now: Date) {
  const dated = receivables.map((receivable) => ({
    ...receivable,
    daysOverdue: daysOverdue(receivable.dueDate, now),
  }));
  return {
    open: dated.filter((receivable) => receivable.daysOverdue <= 0),
    overdue: dated.filter((receivable) => receivable.daysOverdue > 0),
  };
}

function totalCents(receivables: CardReceivable[]): number {
  return receivables.reduce((total, { amountCents }) => total + amountCents, 0);
}

// Longest overdue first, as the most urgent to collect. The receivable number
// breaks ties, so the order never depends on how the database returned them.
function overdueList(
  overdue: ReturnType<typeof splitByDueDate>["overdue"],
): CustomerCard["overdueReceivables"] {
  return overdue
    .toSorted((a, b) => b.daysOverdue - a.daysOverdue || a.erpId - b.erpId)
    .map((receivable) => ({
      erpId: receivable.erpId,
      installment: receivable.installment,
      amountCents: receivable.amountCents,
      dueDate: calendarDate(receivable.dueDate),
      daysOverdue: receivable.daysOverdue,
    }));
}

function toCard(
  {
    creditLimitCents,
    receivables,
    risk,
    erpRefreshedAt,
    ...customer
  }: StoredCustomer,
  reader: CustomerReader,
  now: Date,
): CustomerCard {
  const { open, overdue } = splitByDueDate(receivables, now);
  return {
    ...customer,
    credit: {
      limitCents: creditLimitCents,
      openCents: totalCents(open),
      overdueCents: totalCents(overdue),
      availableCents: getAvailableCreditCents(creditLimitCents, receivables),
    },
    overdueReceivables: overdueList(overdue),
    newOrder: newOrderFor(reader, customer.status),
    risk: risk
      ? { ...risk, calculatedAt: risk.calculatedAt.toISOString() }
      : null,
    erpRefreshedAt: erpRefreshedAt?.toISOString() ?? null,
  };
}

export class CustomersService {
  constructor(
    private readonly repository: CustomersRepository,
    private readonly now: () => Date,
  ) {}

  // The text arrives already trimmed. An empty one lists the caller's scope.
  async search(
    reader: CustomerReader,
    text: string,
  ): Promise<CustomerSummary[]> {
    if (text.length === 0) {
      return this.repository.searchCustomers(
        scopeFor(reader),
        null,
        SEARCH_RULES.maxListResults,
      );
    }
    if (text.length < SEARCH_RULES.minQueryLength) {
      return [];
    }
    return this.repository.searchCustomers(
      scopeFor(reader),
      { text, cnpjPrefix: cnpjPrefixOf(text) },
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
