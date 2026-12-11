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

// A case-insensitive Prisma filter is an ILIKE that receives \, % and _ as they
// are, so they are escaped to stay plain text. The backslash goes first;
// otherwise the ones added for % and _ would be escaped again.
function escapeLike(text: string): string {
  return text
    .replaceAll("\\", "\\\\")
    .replaceAll("%", "\\%")
    .replaceAll("_", "\\_");
}

// A customer matches when any of the criteria does.
function matchingAny({ text, cnpjPrefix }: SearchCriteria) {
  const pattern = escapeLike(text);
  const mode = "insensitive" as const;
  return [
    { name: { contains: pattern, mode } },
    { erpId: { startsWith: pattern, mode } },
    // Digits only, so there is nothing to escape.
    ...(cnpjPrefix === null ? [] : [{ cnpj: { startsWith: cnpjPrefix } }]),
  ];
}

const summarySelect = {
  id: true,
  erpId: true,
  name: true,
  cnpj: true,
  city: true,
  state: true,
  segment: true,
  status: true,
  seller: { select: { id: true, name: true } },
} as const;

// Unpaid is any status but PAID, as in the available credit (RN-01).
const unpaidReceivables = {
  where: { status: { not: "PAID" } },
  select: {
    erpId: true,
    installment: true,
    amountCents: true,
    dueDate: true,
    status: true,
  },
} as const;

export class PrismaCustomersRepository implements CustomersRepository {
  constructor(private readonly database: Database) {}

  searchCustomers(
    scope: CustomerScope,
    criteria: SearchCriteria | null,
    limit: number,
  ) {
    return this.database.customer.findMany({
      where: {
        ...portfolioFilter(scope),
        ...(criteria && { OR: matchingAny(criteria) }),
      },
      orderBy: [{ name: "asc" }, { erpId: "asc" }],
      take: limit,
      select: summarySelect,
    });
  }

  async findCustomer(scope: CustomerScope, customerId: string) {
    const customer = await this.database.customer.findFirst({
      where: { ...portfolioFilter(scope), id: customerId },
      select: {
        ...summarySelect,
        erpSellerName: true,
        creditLimitCents: true,
        erpRefreshedAt: true,
        receivables: unpaidReceivables,
      },
    });
    if (!customer) return null;
    const risk = await this.database.churnRisk.findUnique({
      where: { customerCode: customer.erpId },
      select: { band: true, mainReason: true, calculatedAt: true },
    });
    return { ...customer, risk };
  }
}
