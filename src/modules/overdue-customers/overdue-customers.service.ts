import { format } from "date-fns";

const MS_PER_DAY = 86_400_000;
const DAY_FORMAT = "yyyy-MM-dd";

export interface UnpaidReceivableRecord {
  erpId: number;
  installment: string;
  amountCents: number;
  dueDate: Date;
  customer: {
    id: string;
    erpId: string;
    name: string;
    erpSellerName: string | null;
    seller: { id: string; name: string } | null;
  };
}

export interface OverdueCustomersRepository {
  listUnpaidReceivables: () => Promise<UnpaidReceivableRecord[]>;
}

export interface OverdueSeller {
  id: string;
  name: string;
}

export interface OverdueReceivableItem {
  erpId: number;
  installment: string;
  dueDate: string;
  daysLate: number;
  amountCents: number;
}

export interface OverdueCustomerItem {
  customer: { id: string; code: string; name: string };
  seller: OverdueSeller | null;
  overdueCents: number;
  maxDaysLate: number;
  receivables: OverdueReceivableItem[];
}

export interface OverdueCustomersResponse {
  sellers: OverdueSeller[];
  items: OverdueCustomerItem[];
}

export interface OverdueCustomersService {
  list: (filter: { sellerId?: string }) => Promise<OverdueCustomersResponse>;
}

export interface OverdueCustomersServiceDependencies {
  repository: OverdueCustomersRepository;
  now: () => Date;
}

function recifeCalendarDay(instant: Date): Date {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Recife",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const part = (type: string) =>
    Number(parts.find((entry) => entry.type === type)?.value);
  return new Date(part("year"), part("month") - 1, part("day"));
}

function storedUtcCalendarDay(stored: Date): Date {
  return new Date(
    stored.getUTCFullYear(),
    stored.getUTCMonth(),
    stored.getUTCDate(),
  );
}

function calendarDaysBetween(earlier: Date, later: Date): number {
  return Math.round((later.getTime() - earlier.getTime()) / MS_PER_DAY);
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

// The portfolio is the seller_id link kept by the customer portfolio rule
// (ADR-0008). An unlinked customer stays under its ERP seller name exactly as
// stored, so no user is matched by name here.
function resolveSeller(
  customer: UnpaidReceivableRecord["customer"],
): OverdueSeller | null {
  if (customer.seller !== null) {
    return customer.seller;
  }
  const erpSellerName = customer.erpSellerName;
  if (erpSellerName === null || erpSellerName.trim().length === 0) {
    return null;
  }
  return { id: erpSellerName, name: erpSellerName };
}

function compareOverdueReceivables(
  a: OverdueReceivableItem,
  b: OverdueReceivableItem,
): number {
  return b.daysLate - a.daysLate || a.erpId - b.erpId;
}

function compareOverdueCustomers(
  a: OverdueCustomerItem,
  b: OverdueCustomerItem,
): number {
  return (
    b.maxDaysLate - a.maxDaysLate ||
    b.overdueCents - a.overdueCents ||
    compareText(a.customer.code, b.customer.code)
  );
}

function collectDistinctSellers(
  entries: Iterable<OverdueCustomerItem>,
): OverdueSeller[] {
  const sellersById = new Map<string, OverdueSeller>();
  for (const entry of entries) {
    if (entry.seller) {
      sellersById.set(entry.seller.id, entry.seller);
    }
  }
  return [...sellersById.values()].sort((a, b) => compareText(a.name, b.name));
}

export function createOverdueCustomersService(
  dependencies: OverdueCustomersServiceDependencies,
): OverdueCustomersService {
  const { repository, now } = dependencies;

  return {
    async list(filter) {
      const today = recifeCalendarDay(now());
      const unpaid = await repository.listUnpaidReceivables();

      const grouped = new Map<string, OverdueCustomerItem>();

      for (const record of unpaid) {
        const dueDay = storedUtcCalendarDay(record.dueDate);
        const daysLate = calendarDaysBetween(dueDay, today);
        if (daysLate <= 0) {
          continue;
        }

        const seller = resolveSeller(record.customer);

        const existing = grouped.get(record.customer.id) ?? {
          customer: {
            id: record.customer.id,
            code: record.customer.erpId,
            name: record.customer.name,
          },
          seller,
          overdueCents: 0,
          maxDaysLate: 0,
          receivables: [],
        };

        existing.overdueCents += record.amountCents;
        existing.maxDaysLate = Math.max(existing.maxDaysLate, daysLate);
        existing.receivables.push({
          erpId: record.erpId,
          installment: record.installment,
          dueDate: format(dueDay, DAY_FORMAT),
          daysLate,
          amountCents: record.amountCents,
        });
        grouped.set(record.customer.id, existing);
      }

      for (const entry of grouped.values()) {
        entry.receivables.sort(compareOverdueReceivables);
      }

      const sellers = collectDistinctSellers(grouped.values());
      const requestedSeller = filter.sellerId;

      const items: OverdueCustomerItem[] = [...grouped.values()]
        .filter(
          (entry) => !requestedSeller || entry.seller?.id === requestedSeller,
        )
        .sort(compareOverdueCustomers);

      return { sellers, items };
    },
  };
}
