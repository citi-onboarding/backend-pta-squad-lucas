import type { Database } from "../../shared/database/create-database.js";
import type {
  CustomerScope,
  CustomersRepository,
} from "./customers.service.js";

// Part of every query, so it applies before the record limit.
function portfolioFilter(scope: CustomerScope) {
  return scope === "all" ? {} : { sellerId: scope.sellerId };
}

export class PrismaCustomersRepository implements CustomersRepository {
  constructor(private readonly database: Database) {}

  searchCustomers(scope: CustomerScope, text: string, limit: number) {
    return this.database.customer.findMany({
      where: {
        ...portfolioFilter(scope),
        name: { contains: text, mode: "insensitive" },
      },
      orderBy: [{ name: "asc" }, { erpId: "asc" }],
      take: limit,
      select: { id: true, erpId: true, name: true },
    });
  }

  findCustomer(scope: CustomerScope, customerId: string) {
    return this.database.customer.findFirst({
      where: { ...portfolioFilter(scope), id: customerId },
      select: { id: true, erpId: true, name: true, status: true },
    });
  }
}
