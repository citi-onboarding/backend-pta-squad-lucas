import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  dashboardSummaryResponseSchema,
  weeklyRevenueQuerySchema,
  weeklyRevenueResponseSchema,
} from "./dashboard.schemas.js";

openApiRegistry.register("WeeklyRevenueResponse", weeklyRevenueResponseSchema);
openApiRegistry.register(
  "DashboardSummaryResponse",
  dashboardSummaryResponseSchema,
);

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/dashboard/weekly-revenue",
  tags: ["Dashboard"],
  summary:
    "Compute weekly commercial revenue uniting historical and ERP receivables without duplication",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: {
    query: weeklyRevenueQuerySchema,
  },
  responses: {
    200: {
      description:
        "Weekly commercial revenue compared to the previous week, grouped by seller and by state",
      content: {
        "application/json": { schema: weeklyRevenueResponseSchema },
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

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/dashboard/summary",
  tags: ["Dashboard"],
  summary:
    "Consolidated weekly revenue, overdue customers, and churn risk summary for the manager mobile app",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  responses: {
    200: {
      description:
        "Consolidated weekly revenue, overdue exposure, and churn risk counts",
      content: {
        "application/json": { schema: dashboardSummaryResponseSchema },
      },
    },
    401: {
      description: "Authentication is required",
      content: problemContent,
    },
    403: {
      description: "Manager role is required",
      content: problemContent,
    },
  },
});
