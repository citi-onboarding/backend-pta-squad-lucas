import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  ORDER_PAGE_SIZE,
  orderHistoryEntrySchema,
  orderTrackingQuerySchema,
  trackedOrderListSchema,
  trackedOrderSchema,
  trackedOrderSummarySchema,
} from "./order-tracking.schemas.js";
import { draftParamsSchema } from "./orders.schemas.js";

openApiRegistry.register("TrackedOrderSummary", trackedOrderSummarySchema);
openApiRegistry.register("TrackedOrder", trackedOrderSchema);
openApiRegistry.register("OrderHistoryEntry", orderHistoryEntrySchema);

function problem(description: string) {
  return { description, content: problemContent };
}

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/mine",
  tags: ["Orders"],
  summary:
    "List orders visible to the authenticated user by role (RN-08), newest first",
  description:
    `Pages hold up to ${String(ORDER_PAGE_SIZE)} orders. Send nextCursor as ` +
    "cursor, with the same filters, to read the next page.",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { query: orderTrackingQuerySchema },
  responses: {
    200: {
      description: "A page of orders within the actor's role scope",
      content: { "application/json": { schema: trackedOrderListSchema } },
    },
    400: problem("Invalid request"),
    401: problem("Seller, manager, or finance credentials are required"),
    403: problem("Seller, manager, or finance role is required"),
    500: problem("Unexpected error"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/mine/{id}",
  tags: ["Orders"],
  summary:
    "Read one order visible to the authenticated user with its items and status history",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { params: draftParamsSchema },
  responses: {
    200: {
      description: "The order, in any status",
      content: { "application/json": { schema: trackedOrderSchema } },
    },
    400: problem("Invalid request"),
    401: problem("Seller, manager, or finance credentials are required"),
    403: problem("Seller, manager, or finance role is required"),
    404: problem("Order not found"),
    500: problem("Unexpected error"),
  },
});
