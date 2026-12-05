import { z } from "../../shared/http/openapi-zod.js";

// Strict: no query parameter can choose the scope (RN-08).
export const orderTrackingQuerySchema = z.strictObject({});

export const trackedOrderSummarySchema = z.strictObject({ id: z.uuid() });

export const trackedOrderListSchema = z.strictObject({
  orders: z.array(trackedOrderSummarySchema),
});

export const trackedOrderSchema = z.strictObject({
  ...trackedOrderSummarySchema.shape,
});

export type TrackedOrderSummary = z.infer<typeof trackedOrderSummarySchema>;
export type TrackedOrder = z.infer<typeof trackedOrderSchema>;
