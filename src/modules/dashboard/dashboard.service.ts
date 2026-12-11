import { addMonths, endOfMonth, format, subWeeks } from "date-fns";

import { HttpProblem } from "../../shared/http/problem.js";
import {
  summarizeCategories,
  type OrderCategoryLine,
} from "./category-breakdown.js";
import {
  ERP_CUTOFF_DAY,
  computeWeekBounds,
  formatStoredUtcDay,
  parseIsoCalendarDay,
  recifeCalendarDay,
} from "./dashboard-dates.js";
import type {
  MonthlyRevenueDetail,
  MonthlyRevenueResponse,
} from "./dashboard.schemas.js";
import {
  getIssuedReceivables,
  type IssuedReceivablesRepository,
  type UnifiedIssuedReceivable,
} from "./issued-receivables.js";

const DAY_FORMAT = "yyyy-MM-dd";
const MONTH_FORMAT = "yyyy-MM";
const FIRST_REVENUE_MONTH = "2025-01";
const UNASSIGNED_SELLER_KEY = "__UNASSIGNED__";
const UNASSIGNED_SELLER_LABEL = "Sem carteira";

export interface WeeklySellerBreakdown {
  sellerId: string | null;
  sellerName: string;
  revenueCents: number;
  sharePct: number;
}

export interface WeeklyStateBreakdown {
  state: string;
  revenueCents: number;
  sharePct: number;
}

export interface WeeklyRevenueResponse {
  weekStart: string;
  weekEnd: string;
  previousWeekStart: string;
  previousWeekEnd: string;
  isCurrentWeek: boolean;
  totalCents: number;
  previousWeekCents: number;
  changePct: number | null;
  bySeller: WeeklySellerBreakdown[];
  byState: WeeklyStateBreakdown[];
}

export interface UnpaidReceivableSummaryRecord {
  customerId: string;
  amountCents: number;
  dueDate: Date;
}

export interface ChurnRiskCounts {
  highCount: number;
  mediumCount: number;
}

export interface DashboardRepository extends IssuedReceivablesRepository {
  listHistoricalCategoryLines: (
    from: Date,
    to: Date,
  ) => Promise<OrderCategoryLine[]>;
  listPortalCategoryLines: (
    from: Date,
    to: Date,
  ) => Promise<OrderCategoryLine[]>;
  listUnpaidReceivables: () => Promise<UnpaidReceivableSummaryRecord[]>;
  countChurnRiskByBand: () => Promise<ChurnRiskCounts>;
}

export interface DashboardSummaryResponse {
  revenue: {
    weekStart: string;
    weekEnd: string;
    totalCents: number;
    previousWeekCents: number;
    changePct: number | null;
    bySeller: WeeklySellerBreakdown[];
  };
  overdue: {
    customerCount: number;
    totalOverdueCents: number;
  };
  churnRisk: ChurnRiskCounts;
}

export interface DashboardService {
  getWeeklyRevenue: (filter: {
    weekStart?: string;
  }) => Promise<WeeklyRevenueResponse>;
  getMonthlyRevenue: () => Promise<MonthlyRevenueResponse>;
  getMonthlyRevenueDetail: (month: string) => Promise<MonthlyRevenueDetail>;
  getSummary: () => Promise<DashboardSummaryResponse>;
}

export interface DashboardServiceDependencies {
  repository: DashboardRepository;
  now: () => Date;
}

function compareText(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

function sumCents(items: UnifiedIssuedReceivable[]): number {
  return items.reduce((sum, item) => sum + item.amountCents, 0);
}

export function getWeekBounds(referenceDay: Date): {
  weekStart: Date;
  weekEnd: Date;
} {
  return computeWeekBounds(referenceDay);
}

function groupBySeller(
  items: UnifiedIssuedReceivable[],
  totalCents: number,
): WeeklySellerBreakdown[] {
  const grouped = new Map<
    string,
    { sellerId: string | null; sellerName: string; revenueCents: number }
  >();

  for (const item of items) {
    const key = item.seller?.id ?? UNASSIGNED_SELLER_KEY;
    const existing = grouped.get(key) ?? {
      sellerId: item.seller?.id ?? null,
      sellerName: item.seller?.name ?? UNASSIGNED_SELLER_LABEL,
      revenueCents: 0,
    };
    existing.revenueCents += item.amountCents;
    grouped.set(key, existing);
  }

  return [...grouped.values()]
    .map((entry) => ({
      ...entry,
      sharePct: totalCents === 0 ? 0 : (entry.revenueCents / totalCents) * 100,
    }))
    .sort(
      (a, b) =>
        b.revenueCents - a.revenueCents ||
        compareText(a.sellerName, b.sellerName),
    );
}

function groupByState(
  items: UnifiedIssuedReceivable[],
  totalCents: number,
): WeeklyStateBreakdown[] {
  const grouped = new Map<string, number>();

  for (const item of items) {
    grouped.set(item.state, (grouped.get(item.state) ?? 0) + item.amountCents);
  }

  return [...grouped.entries()]
    .map(([state, revenueCents]) => ({
      state,
      revenueCents,
      sharePct: totalCents === 0 ? 0 : (revenueCents / totalCents) * 100,
    }))
    .sort(
      (a, b) =>
        b.revenueCents - a.revenueCents || compareText(a.state, b.state),
    );
}

function summarizeOverdue(
  items: UnpaidReceivableSummaryRecord[],
  todayKey: string,
): { customerCount: number; totalOverdueCents: number } {
  const overdueCustomers = new Set<string>();
  let totalOverdueCents = 0;

  for (const item of items) {
    if (formatStoredUtcDay(item.dueDate) < todayKey) {
      overdueCustomers.add(item.customerId);
      totalOverdueCents += item.amountCents;
    }
  }

  return {
    customerCount: overdueCustomers.size,
    totalOverdueCents,
  };
}

export function createDashboardService(
  dependencies: DashboardServiceDependencies,
): DashboardService {
  const { repository, now } = dependencies;

  async function getWeeklyRevenue(filter: {
    weekStart?: string;
  }): Promise<WeeklyRevenueResponse> {
    const today = recifeCalendarDay(now());
    const currentBounds = getWeekBounds(today);
    const selectedBounds =
      filter.weekStart === undefined
        ? currentBounds
        : getWeekBounds(parseIsoCalendarDay(filter.weekStart));

    const previousWeekStart = subWeeks(selectedBounds.weekStart, 1);
    const previousWeekEnd = subWeeks(selectedBounds.weekEnd, 1);

    const [current, previous] = await Promise.all([
      getIssuedReceivables(
        repository,
        selectedBounds.weekStart,
        selectedBounds.weekEnd,
      ),
      getIssuedReceivables(repository, previousWeekStart, previousWeekEnd),
    ]);

    const totalCents = sumCents(current);
    const previousWeekCents = sumCents(previous);
    const changePct =
      previousWeekCents === 0
        ? null
        : ((totalCents - previousWeekCents) / previousWeekCents) * 100;

    const selectedStartKey = format(selectedBounds.weekStart, DAY_FORMAT);
    const currentStartKey = format(currentBounds.weekStart, DAY_FORMAT);

    return {
      weekStart: selectedStartKey,
      weekEnd: format(selectedBounds.weekEnd, DAY_FORMAT),
      previousWeekStart: format(previousWeekStart, DAY_FORMAT),
      previousWeekEnd: format(previousWeekEnd, DAY_FORMAT),
      isCurrentWeek: selectedStartKey === currentStartKey,
      totalCents,
      previousWeekCents,
      changePct,
      bySeller: groupBySeller(current, totalCents),
      byState: groupByState(current, totalCents),
    };
  }

  return {
    getWeeklyRevenue,
    async getMonthlyRevenue() {
      const today = recifeCalendarDay(now());
      const firstDay = parseIsoCalendarDay(`${FIRST_REVENUE_MONTH}-01`);
      const months = new Map<string, number>();
      for (let day = firstDay; day <= today; day = addMonths(day, 1)) {
        months.set(format(day, MONTH_FORMAT), 0);
      }
      for (const title of await getIssuedReceivables(
        repository,
        firstDay,
        today,
      )) {
        const month = title.issuedDay.slice(0, 7);
        months.set(month, (months.get(month) ?? 0) + title.amountCents);
      }
      return {
        months: [...months].map(([month, totalCents]) => ({
          month,
          totalCents,
        })),
      };
    },
    async getMonthlyRevenueDetail(month) {
      const today = recifeCalendarDay(now());
      if (month < FIRST_REVENUE_MONTH || month > format(today, MONTH_FORMAT)) {
        throw new HttpProblem(
          400,
          "Bad Request",
          "The requested month is outside the revenue series.",
        );
      }

      const from = parseIsoCalendarDay(`${month}-01`);
      const monthEnd = endOfMonth(from);
      const to = monthEnd > today ? today : monthEnd;
      const historical = from < ERP_CUTOFF_DAY;
      const previousYearMonth = `${String(Number(month.slice(0, 4)) - 1)}-${month.slice(5)}`;
      const previousFrom =
        previousYearMonth >= FIRST_REVENUE_MONTH
          ? parseIsoCalendarDay(`${previousYearMonth}-01`)
          : null;
      const previousTo = previousFrom ? endOfMonth(previousFrom) : null;
      const [titles, items, previousYearTitles] = await Promise.all([
        getIssuedReceivables(repository, from, to),
        historical
          ? repository.listHistoricalCategoryLines(from, to)
          : repository.listPortalCategoryLines(from, to),
        previousFrom && previousTo
          ? getIssuedReceivables(repository, previousFrom, previousTo)
          : Promise.resolve(null),
      ]);
      const totalCents = sumCents(titles);
      const previousYearTotalCents =
        previousYearTitles === null ? null : sumCents(previousYearTitles);
      const changePct =
        previousYearTotalCents === null || previousYearTotalCents === 0
          ? null
          : ((totalCents - previousYearTotalCents) / previousYearTotalCents) *
            100;
      return {
        month,
        totalCents,
        previousYearTotalCents,
        changePct,
        bySeller: groupBySeller(titles, totalCents),
        categoryBreakdown: summarizeCategories(
          items,
          titles,
          historical ? "HISTORICAL_ORDER_ITEMS" : "PORTAL_ORDER_ITEMS",
        ),
      };
    },
    async getSummary() {
      const todayKey = format(recifeCalendarDay(now()), DAY_FORMAT);
      const [weekly, unpaid, churnRisk] = await Promise.all([
        getWeeklyRevenue({}),
        repository.listUnpaidReceivables(),
        repository.countChurnRiskByBand(),
      ]);

      return {
        revenue: {
          weekStart: weekly.weekStart,
          weekEnd: weekly.weekEnd,
          totalCents: weekly.totalCents,
          previousWeekCents: weekly.previousWeekCents,
          changePct: weekly.changePct,
          bySeller: weekly.bySeller,
        },
        overdue: summarizeOverdue(unpaid, todayKey),
        churnRisk,
      };
    },
  };
}
