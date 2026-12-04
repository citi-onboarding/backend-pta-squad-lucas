import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  overdueCustomerItemSchema,
  overdueCustomersQuerySchema,
  overdueCustomersResponseSchema,
} from "./overdue-customers.schemas.js";

openApiRegistry.register("OverdueCustomerItem", overdueCustomerItemSchema);

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/overdue-customers",
  tags: ["Overdue Customers"],
  summary:
    "List customers with unpaid past-due receivables ordered from longest delay to shortest",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: {
    query: overdueCustomersQuerySchema,
  },
  responses: {
    200: {
      description:
        "Overdue customers ordered by maxDaysLate descending with portfolio filter metadata",
      content: {
        "application/json": { schema: overdueCustomersResponseSchema },
      },
    },
    400: {
      description: "Invalid query parameters",
      content: problemContent,
    },
    401: {
      description: "Authentication is required",
      content: problemContent,
    },
    403: {
      description: "Manager or finance role is required",
      content: problemContent,
    },
  },
});
