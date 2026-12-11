import { z } from "../../shared/http/openapi-zod.js";

export const weeklyRevenueQuerySchema = z.strictObject({
  weekStart: z.iso.date().optional(),
});

export const weeklySellerBreakdownSchema = z.strictObject({
  sellerId: z.string().nullable(),
  sellerName: z.string(),
  revenueCents: z.int().nonnegative(),
  sharePct: z.number().nonnegative(),
});

export const weeklyStateBreakdownSchema = z.strictObject({
  state: z.string(),
  revenueCents: z.int().nonnegative(),
  sharePct: z.number().nonnegative(),
});

export const weeklyRevenueResponseSchema = z.strictObject({
  weekStart: z.iso.date(),
  weekEnd: z.iso.date(),
  previousWeekStart: z.iso.date(),
  previousWeekEnd: z.iso.date(),
  isCurrentWeek: z.boolean(),
  totalCents: z.int().nonnegative(),
  previousWeekCents: z.int().nonnegative(),
  changePct: z.number().nullable(),
  bySeller: z.array(weeklySellerBreakdownSchema),
  byState: z.array(weeklyStateBreakdownSchema),
});

const monthKey = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const monthlyRevenueParamsSchema = z.strictObject({ month: monthKey });

export const monthlyRevenueResponseSchema = z.strictObject({
  months: z.array(
    z.strictObject({ month: monthKey, totalCents: z.int().nonnegative() }),
  ),
});

export const monthlyRevenueDetailSchema = z.strictObject({
  month: monthKey,
  totalCents: z.int().nonnegative(),
  previousYearTotalCents: z.int().nonnegative().nullable(),
  changePct: z.number().nullable(),
  bySeller: z.array(weeklySellerBreakdownSchema),
  categoryBreakdown: z.strictObject({
    source: z.enum(["HISTORICAL_ORDER_ITEMS", "PORTAL_ORDER_ITEMS"]),
    coverage: z.enum(["AVAILABLE", "PARTIAL", "UNAVAILABLE"]),
    items: z.array(
      z.strictObject({ category: z.string().nullable(), amountCents: z.int() }),
    ),
  }),
});

export type MonthlyRevenueResponse = z.infer<
  typeof monthlyRevenueResponseSchema
>;
export type MonthlyRevenueDetail = z.infer<typeof monthlyRevenueDetailSchema>;

export const dashboardSummaryRevenueSchema = z.strictObject({
  weekStart: z.iso.date(),
  weekEnd: z.iso.date(),
  totalCents: z.int().nonnegative(),
  previousWeekCents: z.int().nonnegative(),
  changePct: z.number().nullable(),
  bySeller: z.array(weeklySellerBreakdownSchema),
});

export const dashboardSummaryOverdueSchema = z.strictObject({
  customerCount: z.int().nonnegative(),
  totalOverdueCents: z.int().nonnegative(),
});

export const dashboardSummaryChurnRiskSchema = z.strictObject({
  highCount: z.int().nonnegative(),
  mediumCount: z.int().nonnegative(),
});

export const dashboardSummaryResponseSchema = z.strictObject({
  revenue: dashboardSummaryRevenueSchema,
  overdue: dashboardSummaryOverdueSchema,
  churnRisk: dashboardSummaryChurnRiskSchema,
});
