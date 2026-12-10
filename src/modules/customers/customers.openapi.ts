import { spreadsheetFileResponse } from "../../shared/http/spreadsheet-openapi.js";
import { EXPORT_MAX_ROWS } from "../../shared/spreadsheet/spreadsheet.js";
import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  customerCardSchema,
  customerParamsSchema,
  customerSearchQuerySchema,
  customerSearchResultSchema,
  customerSummarySchema,
  SEARCH_RULES,
} from "./customers.schemas.js";

openApiRegistry.register("CustomerSummary", customerSummarySchema);
openApiRegistry.register("CustomerCard", customerCardSchema);

// Both routes share the session requirement and the access guard.
const security = [{ bearerAuth: [] }, { cookieAuth: [] }];
const accessResponses = {
  401: { description: "Authentication is required", content: problemContent },
  403: {
    description: "Seller, manager or finance role is required",
    content: problemContent,
  },
};

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/customers/export",
  tags: ["Customers"],
  summary: "Download the customer search result as an Excel file",
  description: `The customers GET /api/v1/customers returns for the same q and caller, in the same order, without pagination and at most ${String(EXPORT_MAX_ROWS)} rows. A cut file is named clientes-AAAA-MM-DD-incompleto.xlsx. One worksheet, Clientes, with a bold header and the text columns Código, Nome, CNPJ, Situação and Vendedor. A text starting with =, +, - or @ gets a leading '.`,
  security,
  request: { query: customerSearchQuerySchema },
  responses: {
    200: spreadsheetFileResponse("The customers as an Excel attachment"),
    400: { description: "Invalid query parameters", content: problemContent },
    ...accessResponses,
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/customers/{id}",
  tags: ["Customers"],
  summary: "Read the card of one customer",
  security,
  request: { params: customerParamsSchema },
  responses: {
    200: {
      description:
        "Credit situation, overdue receivables and new order availability",
      content: { "application/json": { schema: customerCardSchema } },
    },
    400: { description: "Invalid customer ID", content: problemContent },
    ...accessResponses,
    404: {
      description: "The customer is missing or outside the caller's portfolio",
      content: problemContent,
    },
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/customers",
  tags: ["Customers"],
  summary:
    "List customers, or search them by part of the name or by the start of the customer code or CNPJ",
  security,
  request: { query: customerSearchQuerySchema },
  responses: {
    200: {
      description: `Customers of the caller's portfolio, ordered by name and customer code: at most ${String(SEARCH_RULES.maxListResults)} for an empty q, at most ${String(SEARCH_RULES.maxResults)} for a search, and none for a q shorter than ${String(SEARCH_RULES.minQueryLength)} characters`,
      content: {
        "application/json": { schema: customerSearchResultSchema },
      },
    },
    400: { description: "Invalid query parameters", content: problemContent },
    ...accessResponses,
  },
});
