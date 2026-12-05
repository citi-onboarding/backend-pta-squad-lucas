import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  ORDER_PAGE_SIZE,
  orderTrackingQuerySchema,
  trackedOrderListSchema,
  trackedOrderSummarySchema,
} from "./order-tracking.schemas.js";

openApiRegistry.register("TrackedOrderSummary", trackedOrderSummarySchema);

function problem(description: string) {
  return { description, content: problemContent };
}

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/mine",
  tags: ["Orders"],
  summary: "List the orders the user created, newest first",
  description:
    `Pages hold up to ${String(ORDER_PAGE_SIZE)} orders. Send nextCursor as ` +
    "cursor, with the same filters, to read the next page.",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { query: orderTrackingQuerySchema },
  responses: {
    200: {
      description: "A page of the user's orders",
      content: { "application/json": { schema: trackedOrderListSchema } },
    },
    400: problem("Invalid request"),
    401: problem("Seller or manager credentials are required"),
    403: problem("Seller or manager role is required"),
    500: problem("Unexpected error"),
  },
});
