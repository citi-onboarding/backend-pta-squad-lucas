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

// Every route shares the session requirement and the access guard.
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
  method: "post",
  path: "/api/v1/customers/{id}/refresh",
  tags: ["Customers"],
  summary: "Read one customer and its receivables from the ERP now",
  description:
    "Takes no body. Reads the customer's registration and every receivable of it from the ERP, stores them in one transaction and answers the card with the available credit recomputed. A refresh of the same customer already in progress is joined instead of starting another ERP read. When the ERP fails nothing is written.",
  security,
  request: { params: customerParamsSchema },
  responses: {
    200: {
      description:
        "The card built from the stored data after the refresh, with the time the ERP data was read",
      content: { "application/json": { schema: customerCardSchema } },
    },
    400: { description: "Invalid customer ID", content: problemContent },
    ...accessResponses,
    404: {
      description:
        "The customer is missing or outside the caller's portfolio, also when the refresh moved it to another seller",
      content: problemContent,
    },
    502: {
      description:
        "The ERP answered data that cannot be used; nothing was written",
      content: problemContent,
    },
    503: {
      description:
        "The ERP did not answer, or kept answering a rate limit or a server error; nothing was written",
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
      description: `Customers of the caller's portfolio, ordered by name and customer code: at most ${String(SEARCH_RULES.maxListResults)} for an empty q (a missing q is empty), and at most ${String(SEARCH_RULES.maxResults)} for a search`,
      content: {
        "application/json": { schema: customerSearchResultSchema },
      },
    },
    400: { description: "Invalid query parameters", content: problemContent },
    ...accessResponses,
  },
});
