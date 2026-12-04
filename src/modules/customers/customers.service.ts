import { HttpProblem } from "../../shared/http/problem.js";
import type { RequestIdentity } from "../../shared/http/request-identity.js";
import type { CustomerCard, CustomerSummary } from "./customers.schemas.js";

// Which customers a request may reach: every one, or one seller's portfolio.
export type CustomerScope = "all" | { sellerId: string };

export type CustomerReader = Pick<RequestIdentity, "id" | "role">;

export interface CustomersRepository {
  // The scope is applied before the limit.
  searchCustomers: (
    scope: CustomerScope,
    text: string,
    limit: number,
  ) => Promise<CustomerSummary[]>;
  // Null when the customer does not exist or is outside the scope.
  findCustomer: (
    scope: CustomerScope,
    customerId: string,
  ) => Promise<CustomerCard | null>;
}

const SEARCH_LIMIT = 20;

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

export class CustomersService {
  constructor(private readonly repository: CustomersRepository) {}

  search(reader: CustomerReader, text: string): Promise<CustomerSummary[]> {
    return this.repository.searchCustomers(
      scopeFor(reader),
      text,
      SEARCH_LIMIT,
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
