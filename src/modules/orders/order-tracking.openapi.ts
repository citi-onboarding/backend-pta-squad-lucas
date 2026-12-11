import { spreadsheetFileResponse } from "../../shared/http/spreadsheet-openapi.js";
import { EXPORT_MAX_ROWS } from "../../shared/spreadsheet/spreadsheet.js";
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
  path: "/api/v1/orders/mine/export",
  tags: ["Orders"],
  summary: "Download the user's orders as an Excel file",
  description: `The orders GET /api/v1/orders/mine lists for the same filters and user, newest first, without pagination and at most ${String(EXPORT_MAX_ROWS)} rows. A cut file is named pedidos-AAAA-MM-DD-incompleto.xlsx. One worksheet, Pedidos, with a bold header and the columns Número no ERP (number), Código do cliente and Nome do cliente (text), Data de criação (date dd/mm/yyyy, day in America/Recife), Situação (text) and Total (number in reais, #,##0.00). A text starting with =, +, - or @ gets a leading '.`,
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { query: orderExportQuerySchema },
  responses: {
    200: spreadsheetFileResponse("The user's orders as an Excel attachment"),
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
