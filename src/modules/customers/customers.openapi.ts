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

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/customers/{id}",
  tags: ["Customers"],
  summary: "Read the card of one customer",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { params: customerParamsSchema },
  responses: {
    200: {
      description:
        "Credit situation, overdue receivables and new order availability",
      content: { "application/json": { schema: customerCardSchema } },
    },
    400: { description: "Invalid customer ID", content: problemContent },
    401: { description: "Authentication is required", content: problemContent },
    403: {
      description: "Seller, manager or finance role is required",
      content: problemContent,
    },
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
  summary: "Search customers by name, customer code or CNPJ",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { query: customerSearchQuerySchema },
  responses: {
    200: {
      description: `At most ${String(SEARCH_RULES.maxResults)} customers of the caller's portfolio, ordered by name and customer code`,
      content: {
        "application/json": { schema: customerSearchResultSchema },
      },
    },
    400: { description: "Invalid query parameters", content: problemContent },
    401: { description: "Authentication is required", content: problemContent },
    403: {
      description: "Seller, manager or finance role is required",
      content: problemContent,
    },
  },
});
