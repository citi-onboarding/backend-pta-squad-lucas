import { CSV_EXPORT_MAX_ROWS } from "../../shared/csv/csv.js";
import { csvFileResponse } from "../../shared/http/csv-openapi.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  ORDER_PAGE_SIZE,
  orderExportQuerySchema,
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

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/mine/export",
  tags: ["Orders"],
  summary: "Download the user's orders as a CSV file",
  description: `The orders GET /api/v1/orders/mine lists for the same filters and user, newest first, without pagination and at most ${String(CSV_EXPORT_MAX_ROWS)} rows. A cut file is named pedidos-AAAA-MM-DD-incompleto.csv. UTF-8 with a byte order mark, ";" separated, columns Número no ERP, Código do cliente, Nome do cliente, Data de criação, Situação and Total.`,
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { query: orderExportQuerySchema },
  responses: {
    200: csvFileResponse("The user's orders as a CSV attachment"),
    400: problem("Invalid request"),
    401: problem("Seller or manager credentials are required"),
    403: problem("Seller or manager role is required"),
    500: problem("Unexpected error"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/mine/{id}",
  tags: ["Orders"],
  summary: "Read one of the user's orders with its items and status history",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { params: draftParamsSchema },
  responses: {
    200: {
      description: "The order, in any status",
      content: { "application/json": { schema: trackedOrderSchema } },
    },
    400: problem("Invalid request"),
    401: problem("Seller or manager credentials are required"),
    403: problem("Seller or manager role is required"),
    404: problem("Order not found"),
    500: problem("Unexpected error"),
  },
});
