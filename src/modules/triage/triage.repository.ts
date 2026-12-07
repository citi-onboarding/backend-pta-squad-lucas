import type { Database } from "../../shared/database/create-database.js";
import type { TriageReadRepository } from "./triage.tools.js";
import type { CustomerForProposal } from "./triage-order-draft.js";
import type { CustomerLookup } from "./triage-customer-decision.js";

// Which customers a triage may read: every one, or one seller's portfolio.
export type CustomerScope = "all" | { sellerId: string };

// Part of every query on customer data, so it applies before the record limit.
function portfolioFilter(scope: CustomerScope) {
  return scope === "all" ? {} : { sellerId: scope.sellerId };
}

// The catalog read for an order proposal is bounded by this fixed cap.
const MAX_CATALOG_PRODUCTS = 1000;

// Reads the existing tables through the shared database access. Only read
// operations are used here, and every list has a fixed order and a limit.
export function createTriageReadRepository(
  database: Database,
  scope: CustomerScope,
): TriageReadRepository {
  const inPortfolio = portfolioFilter(scope);

  return {
    findCustomers: (filter, limit) =>
      database.customer.findMany({
        where: {
          ...inPortfolio,
          ...(filter.cnpj === undefined ? {} : { cnpj: filter.cnpj }),
          ...(filter.name === undefined
            ? {}
            : { name: { contains: filter.name, mode: "insensitive" } }),
        },
        select: {
          id: true,
          erpId: true,
          name: true,
          cnpj: true,
          city: true,
          state: true,
          segment: true,
          status: true,
          creditLimitCents: true,
        },
        orderBy: [{ name: "asc" }, { erpId: "asc" }],
        take: limit,
      }),

    listReceivables: (customerId, limit) =>
      database.receivable.findMany({
        where: { customerId, customer: inPortfolio },
        select: {
          id: true,
          erpId: true,
          customerId: true,
          erpOrderNumber: true,
          installment: true,
          amountCents: true,
          issuedAt: true,
          dueDate: true,
          paidAt: true,
          status: true,
        },
        orderBy: [{ dueDate: "asc" }, { erpId: "asc" }],
        take: limit,
      }),

    listProducts: (search, limit) =>
      database.product.findMany({
        where: { description: { contains: search, mode: "insensitive" } },
        select: {
          id: true,
          erpId: true,
          description: true,
          category: true,
          unit: true,
          listPriceCents: true,
          active: true,
        },
        orderBy: [{ description: "asc" }, { erpId: "asc" }],
        take: limit,
      }),

    listContracts: (customerId, limit) =>
      database.contract.findMany({
        where: { customerId, customer: inPortfolio },
        select: {
          id: true,
          number: true,
          customerId: true,
          startDate: true,
          endDate: true,
          noticeDays: true,
          autoRenew: true,
          paymentTerms: true,
          minVolumeCents: true,
          hasAmendment: true,
          file: true,
        },
        orderBy: [{ startDate: "asc" }, { number: "asc" }],
        take: limit,
      }),

    listCatalog: () =>
      database.product.findMany({
        select: {
          id: true,
          erpId: true,
          description: true,
          unit: true,
          listPriceCents: true,
          active: true,
        },
        orderBy: { erpId: "asc" },
        take: MAX_CATALOG_PRODUCTS,
      }),

    // The rows come back in the order of the requested ids, which is the
    // order of the customer decision.
    readCustomerChecks: async (customerIds) => {
      if (customerIds.length === 0) {
        return [];
      }
      const rows = await database.customer.findMany({
        where: { ...inPortfolio, id: { in: customerIds } },
        select: {
          id: true,
          status: true,
          creditLimitCents: true,
          receivables: {
            where: { status: { not: "PAID" } },
            select: { amountCents: true, status: true, dueDate: true },
            orderBy: [{ dueDate: "asc" }, { erpId: "asc" }],
          },
        },
      });
      const byId = new Map(rows.map((row) => [row.id, row]));
      return customerIds.flatMap((id): CustomerForProposal[] => {
        const row = byId.get(id);
        return row === undefined ? [] : [row];
      });
    },
  };
}

const MAX_CUSTOMER_CANDIDATES = 50;

const customerSelect = {
  id: true,
  erpId: true,
  name: true,
  cnpj: true,
} as const;

// The customer rules are decided in code; this only reads the stored rows.
export function createCustomerLookup(
  database: Database,
  scope: CustomerScope,
): CustomerLookup {
  const inPortfolio = portfolioFilter(scope);

  return {
    findByCnpjs: (cnpjs) =>
      database.customer.findMany({
        where: { ...inPortfolio, cnpj: { in: cnpjs } },
        select: customerSelect,
        orderBy: [{ name: "asc" }, { erpId: "asc" }],
        take: MAX_CUSTOMER_CANDIDATES,
      }),
    findNameCandidates: (fragment) =>
      database.customer.findMany({
        where: {
          ...inPortfolio,
          name: { contains: fragment, mode: "insensitive" },
        },
        select: customerSelect,
        orderBy: [{ name: "asc" }, { erpId: "asc" }],
        take: MAX_CUSTOMER_CANDIDATES,
      }),
  };
}
