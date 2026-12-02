import type { Database } from "../../shared/database/create-database.js";
import type { TriageReadRepository } from "./triage.tools.js";
import type { CustomerLookup } from "./triage-customer-decision.js";

// Reads the existing tables through the shared database access. Only read
// operations are used here, and every list has a fixed order and a limit.
export function createTriageReadRepository(
  database: Database,
): TriageReadRepository {
  return {
    findCustomers: (filter, limit) =>
      database.customer.findMany({
        where: {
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
        where: { customerId },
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
        where: { customerId },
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
export function createCustomerLookup(database: Database): CustomerLookup {
  return {
    findByCnpjs: (cnpjs) =>
      database.customer.findMany({
        where: { cnpj: { in: cnpjs } },
        select: customerSelect,
        orderBy: [{ name: "asc" }, { erpId: "asc" }],
        take: MAX_CUSTOMER_CANDIDATES,
      }),
    findNameCandidates: (fragment) =>
      database.customer.findMany({
        where: { name: { contains: fragment, mode: "insensitive" } },
        select: customerSelect,
        orderBy: [{ name: "asc" }, { erpId: "asc" }],
        take: MAX_CUSTOMER_CANDIDATES,
      }),
  };
}
