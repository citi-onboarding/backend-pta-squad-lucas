import { format, subWeeks } from "date-fns";

import {
  computeWeekBounds,
  parseIsoCalendarDay,
  recifeCalendarDay,
} from "./dashboard-dates.js";
import {
  getIssuedReceivables,
  type IssuedReceivablesRepository,
  type UnifiedIssuedReceivable,
} from "./issued-receivables.js";

const DAY_FORMAT = "yyyy-MM-dd";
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

export interface DashboardService {
  getWeeklyRevenue: (filter: {
    weekStart?: string;
  }) => Promise<WeeklyRevenueResponse>;
}

export interface DashboardServiceDependencies {
  repository: IssuedReceivablesRepository;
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

export function createDashboardService(
  dependencies: DashboardServiceDependencies,
): DashboardService {
  const { repository, now } = dependencies;

  return {
    async getWeeklyRevenue(filter) {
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
    },
  };
}
