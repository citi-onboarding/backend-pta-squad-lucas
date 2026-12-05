import { z } from "../../shared/http/openapi-zod.js";
import { orderStatusSchema } from "./order-send.schemas.js";

// The last order of a page: where the next one continues.
const cursorPositionSchema = z.strictObject({
  createdAt: z.iso.datetime(),
  id: z.uuid(),
});

export type CursorPosition = z.infer<typeof cursorPositionSchema>;

export function encodeCursor(position: CursorPosition): string {
  return Buffer.from(JSON.stringify(position)).toString("base64url");
}

function decodeCursor(cursor: string): unknown {
  try {
    return JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
  } catch {
    return undefined;
  }
}

// A cursor grants no access, so it is checked for shape only. Any fault is
// reported on the parameter itself.
const cursorSchema = z
  .string()
  .transform((cursor, context) => {
    const position = cursorPositionSchema.safeParse(decodeCursor(cursor));
    if (!position.success) {
      context.addIssue({ code: "custom", message: "Invalid cursor" });
      return z.NEVER;
    }
    return position.data;
  })
  .openapi({ type: "string" });

// Strict: no query parameter can choose the scope (RN-08).
export const orderTrackingQuerySchema = z.strictObject({
  customerId: z.uuid().optional(),
  status: orderStatusSchema.optional(),
  cursor: cursorSchema.optional(),
});

export const trackedOrderSummarySchema = z.strictObject({
  id: z.uuid(),
  status: orderStatusSchema,
  createdAt: z.iso.datetime(),
  customer: z.strictObject({
    id: z.uuid(),
    erpId: z.string(),
    name: z.string(),
  }),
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
