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
