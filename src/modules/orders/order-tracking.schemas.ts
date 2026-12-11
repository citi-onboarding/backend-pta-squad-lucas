import { z } from "../../shared/http/openapi-zod.js";
import { cursorSchema } from "./order-cursor.js";
import { orderStatusSchema } from "./order-send.schemas.js";
import { draftItemSchema } from "./orders.schemas.js";

export const ORDER_PAGE_SIZE = 20;

// Strict: unknown parameters are refused; sellerId narrows within the actor's
// role scope (RN-08).
export const orderTrackingQuerySchema = z.strictObject({
  customerId: z.uuid().optional(),
  sellerId: z.uuid().optional(),
  status: orderStatusSchema.optional(),
  cursor: cursorSchema.optional(),
});

// The list filters without the cursor: an export has no pages.
export const orderExportQuerySchema = orderTrackingQuerySchema.omit({
  cursor: true,
});

export const trackedCustomerSchema = z.strictObject({
  id: z.uuid(),
  erpId: z.string(),
  name: z.string(),
});

export const trackedSellerSchema = z.strictObject({
  id: z.uuid(),
  name: z.string(),
});

export const trackedOrderSummarySchema = z.strictObject({
  id: z.uuid(),
  status: orderStatusSchema,
  createdAt: z.iso.datetime(),
  customer: trackedCustomerSchema,
  seller: trackedSellerSchema.nullable(),
  totalCents: z.int(),
  erpOrderNumber: z.int().nullable(),
});

export const trackedOrderListSchema = z.strictObject({
  orders: z.array(trackedOrderSummarySchema),
  nextCursor: z.string().min(1).nullable(),
});

// Who made the change, by current name; never an e-mail address or a role.
export const orderHistoryEntrySchema = z.strictObject({
  occurredAt: z.iso.datetime({ offset: true }),
  previousStatus: orderStatusSchema.nullable(),
  nextStatus: orderStatusSchema,
  reason: z.string().nullable(),
  actor: z.strictObject({ id: z.uuid(), name: z.string() }),
});

export const trackedOrderSchema = z.strictObject({
  ...trackedOrderSummarySchema.shape,
  updatedAt: z.iso.datetime(),
  reviewedTotalCents: z.int(),
  erpTotalCents: z.int().nullable(),
  // Sent to finance with the forward, and given by finance on a rejection.
  justification: z.string().nullable(),
  rejectionReason: z.string().nullable(),
  items: z.array(draftItemSchema),
  history: z.array(orderHistoryEntrySchema),
});

export type OrderTrackingQuery = z.infer<typeof orderTrackingQuerySchema>;
export type OrderExportQuery = z.infer<typeof orderExportQuerySchema>;
export type TrackedOrderSummary = z.infer<typeof trackedOrderSummarySchema>;
export type TrackedOrderList = z.infer<typeof trackedOrderListSchema>;
export type TrackedOrder = z.infer<typeof trackedOrderSchema>;
export type OrderHistoryEntry = z.infer<typeof orderHistoryEntrySchema>;
