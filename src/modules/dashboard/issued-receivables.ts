import {
  ERP_CUTOFF_DAY,
  PRE_CUTOFF_LAST_DAY,
  formatStoredUtcDay,
  normalizeCalendarDay,
} from "./dashboard-dates.js";

const UNKNOWN_STATE_LABEL = "Não informado";

export interface IssuedCustomerSummary {
  erpId: string;
  state: string;
  erpSellerName: string | null;
  seller: { id: string; name: string } | null;
}

export interface ErpReceivableRecord {
  erpId: number;
  erpOrderNumber: number;
  amountCents: number;
  issuedAt: Date;
  customer: IssuedCustomerSummary;
}

export interface HistoricalReceivableRecord {
  titleId: number;
  customerCode: string;
  orderNumber: number;
  amountCents: number;
  issuedAt: Date;
  status: "PAID" | "OPEN" | "OVERDUE" | "REVERSED";
}

export interface IssuedReceivablesRepository {
  listErpReceivablesInPeriod: (
    fromDay: Date,
    toDay: Date,
  ) => Promise<ErpReceivableRecord[]>;
  listHistoricalReceivablesInPeriod: (
    fromDay: Date,
    toDay: Date,
  ) => Promise<HistoricalReceivableRecord[]>;
  findExistingErpTitleIds: (titleIds: number[]) => Promise<Set<number>>;
  findCustomersByErpIds: (
    erpIds: string[],
  ) => Promise<Map<string, IssuedCustomerSummary>>;
}

export interface UnifiedIssuedReceivable {
  titleNumber: number;
  orderNumber: number;
  customerCode: string;
  source: "ERP" | "HISTORICAL";
  amountCents: number;
  issuedDay: string;
  state: string;
  seller: { id: string; name: string } | null;
}

function resolveSellerPortfolio(
  customer: IssuedCustomerSummary | undefined,
): { id: string; name: string } | null {
  if (!customer) {
    return null;
  }
  if (customer.seller !== null) {
    return customer.seller;
  }
  const erpSellerName = customer.erpSellerName;
  if (erpSellerName === null || erpSellerName.trim().length === 0) {
    return null;
  }
  return { id: erpSellerName, name: erpSellerName };
}

async function readErpSlice(
  repository: IssuedReceivablesRepository,
  from: Date,
  to: Date,
): Promise<UnifiedIssuedReceivable[]> {
  if (to.getTime() < ERP_CUTOFF_DAY.getTime()) {
    return [];
  }
  const erpStart =
    from.getTime() > ERP_CUTOFF_DAY.getTime() ? from : ERP_CUTOFF_DAY;
  const erpRows = await repository.listErpReceivablesInPeriod(erpStart, to);

  return erpRows.map((row) => ({
    titleNumber: row.erpId,
    orderNumber: row.erpOrderNumber,
    customerCode: row.customer.erpId,
    source: "ERP",
    amountCents: row.amountCents,
    issuedDay: formatStoredUtcDay(row.issuedAt),
    state: row.customer.state,
    seller: resolveSellerPortfolio(row.customer),
  }));
}

async function readHistoricalSlice(
  repository: IssuedReceivablesRepository,
  from: Date,
  to: Date,
): Promise<UnifiedIssuedReceivable[]> {
  if (from.getTime() >= ERP_CUTOFF_DAY.getTime()) {
    return [];
  }
  const histEnd =
    to.getTime() < PRE_CUTOFF_LAST_DAY.getTime() ? to : PRE_CUTOFF_LAST_DAY;
  const rawHistorical = await repository.listHistoricalReceivablesInPeriod(
    from,
    histEnd,
  );
  const activeHistorical = rawHistorical.filter(
    (row) => row.status !== "REVERSED",
  );
  if (activeHistorical.length === 0) {
    return [];
  }

  const candidateIds = activeHistorical.map((row) => row.titleId);
  const existingErpIds = await repository.findExistingErpTitleIds(candidateIds);
  const nonOverlapping = activeHistorical.filter(
    (row) => !existingErpIds.has(row.titleId),
  );
  if (nonOverlapping.length === 0) {
    return [];
  }

  const customerCodes = [
    ...new Set(nonOverlapping.map((row) => row.customerCode)),
  ];
  const customersByCode = await repository.findCustomersByErpIds(customerCodes);

  return nonOverlapping.map((row) => {
    const customer = customersByCode.get(row.customerCode);
    return {
      titleNumber: row.titleId,
      orderNumber: row.orderNumber,
      customerCode: row.customerCode,
      source: "HISTORICAL",
      amountCents: row.amountCents,
      issuedDay: formatStoredUtcDay(row.issuedAt),
      state: customer?.state ?? UNKNOWN_STATE_LABEL,
      seller: resolveSellerPortfolio(customer),
    };
  });
}

export async function getIssuedReceivables(
  repository: IssuedReceivablesRepository,
  fromDay: Date,
  toDay: Date,
): Promise<UnifiedIssuedReceivable[]> {
  const from = normalizeCalendarDay(fromDay);
  const to = normalizeCalendarDay(toDay);
  if (from.getTime() > to.getTime()) {
    return [];
  }

  const [historicalItems, erpItems] = await Promise.all([
    readHistoricalSlice(repository, from, to),
    readErpSlice(repository, from, to),
  ]);

  return [...historicalItems, ...erpItems].sort((a, b) => {
    if (a.issuedDay < b.issuedDay) return -1;
    if (a.issuedDay > b.issuedDay) return 1;
    return a.titleNumber - b.titleNumber;
  });
}
