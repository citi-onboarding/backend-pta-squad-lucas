import { z } from "../../shared/http/openapi-zod.js";
import { cursorSchema } from "./order-cursor.js";
import { orderStatusSchema } from "./order-send.schemas.js";

export const ORDER_PAGE_SIZE = 20;

// Strict: no query parameter can choose the scope (RN-08).
export const orderTrackingQuerySchema = z.strictObject({
  customerId: z.uuid().optional(),
  status: orderStatusSchema.optional(),
  cursor: cursorSchema.optional(),
});

export const trackedCustomerSchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  name: z.string(),
});

export const trackedOrderSummarySchema = z.strictObject({
  id: z.uuid(),
  status: orderStatusSchema,
  createdAt: z.iso.datetime(),
  customer: trackedCustomerSchema,
  totalCents: z.int(),
  erpOrderNumber: z.int().nullable(),
});

export const trackedOrderListSchema = z.strictObject({
  orders: z.array(trackedOrderSummarySchema),
  nextCursor: z.string().min(1).nullable(),
});

export const trackedOrderSchema = z.strictObject({ id: z.uuid() });

export type OrderTrackingQuery = z.infer<typeof orderTrackingQuerySchema>;
export type TrackedOrderSummary = z.infer<typeof trackedOrderSummarySchema>;
export type TrackedOrderList = z.infer<typeof trackedOrderListSchema>;
export type TrackedOrder = z.infer<typeof trackedOrderSchema>;
