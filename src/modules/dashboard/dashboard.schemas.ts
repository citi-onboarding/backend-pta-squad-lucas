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
