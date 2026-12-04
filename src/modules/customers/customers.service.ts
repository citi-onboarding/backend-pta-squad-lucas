import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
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
  ) => Promise<CustomerCard | null>;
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

export class CustomersService {
  constructor(private readonly repository: CustomersRepository) {}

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
    return customer;
  }
}
