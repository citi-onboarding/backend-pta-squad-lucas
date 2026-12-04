import type { Database } from "../../shared/database/create-database.js";
import type {
  CustomerScope,
  CustomersRepository,
  SearchCriteria,
} from "./customers.service.js";

// Part of every query, so it applies before the record limit.
function portfolioFilter(scope: CustomerScope) {
  return scope === "all" ? {} : { sellerId: scope.sellerId };
}

// Prisma passes \, % and _ to ILIKE as they are. The backslash goes first, so
// the ones added for % and _ are not escaped again.
function escapeLike(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

export class PrismaCustomersRepository implements CustomersRepository {
  constructor(private readonly database: Database) {}

  searchCustomers(
    scope: CustomerScope,
    { text, cnpjDigits }: SearchCriteria,
    limit: number,
  ) {
    const pattern = escapeLike(text);
    return this.database.customer.findMany({
      where: {
        ...portfolioFilter(scope),
        OR: [
          { name: { contains: pattern, mode: "insensitive" } },
          { erpId: { equals: pattern, mode: "insensitive" } },
          ...(cnpjDigits === null ? [] : [{ cnpj: { contains: cnpjDigits } }]),
        ],
      },
      orderBy: [{ name: "asc" }, { erpId: "asc" }],
      take: limit,
      select: {
        id: true,
        erpId: true,
        name: true,
        cnpj: true,
        city: true,
        state: true,
        segment: true,
        status: true,
        seller: { select: { id: true, name: true } },
      },
    });
  }

  findCustomer(scope: CustomerScope, customerId: string) {
    return this.database.customer.findFirst({
      where: { ...portfolioFilter(scope), id: customerId },
      select: { id: true, erpId: true, name: true, status: true },
    });
  }
}
