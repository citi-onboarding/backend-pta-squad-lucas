import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  dashboardSummaryResponseSchema,
  monthlyRevenueDetailSchema,
  monthlyRevenueParamsSchema,
  monthlyRevenueResponseSchema,
  weeklyRevenueQuerySchema,
  weeklyRevenueResponseSchema,
} from "./dashboard.schemas.js";

openApiRegistry.register("WeeklyRevenueResponse", weeklyRevenueResponseSchema);
openApiRegistry.register(
  "MonthlyRevenueResponse",
  monthlyRevenueResponseSchema,
);
openApiRegistry.register("MonthlyRevenueDetail", monthlyRevenueDetailSchema);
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
  path: "/api/v1/dashboard/monthly-revenue",
  tags: ["Dashboard"],
  summary:
    "List monthly commercial revenue from January 2025 through the current month in Recife",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  responses: {
    200: {
      description: "Chronological monthly revenue in cents",
      content: { "application/json": { schema: monthlyRevenueResponseSchema } },
    },
    401: { description: "Authentication is required", content: problemContent },
    403: {
      description: "Manager or finance role is required",
      content: problemContent,
    },
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/dashboard/monthly-revenue/{month}",
  tags: ["Dashboard"],
  summary:
    "Read a month's revenue by seller and recorded order amounts by product category",
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
  request: { params: monthlyRevenueParamsSchema },
  responses: {
    200: {
      description:
        "Monthly seller revenue and the available order-item category amounts",
      content: { "application/json": { schema: monthlyRevenueDetailSchema } },
    },
    400: {
      description: "Invalid month format or month outside the revenue series",
      content: problemContent,
    },
    401: { description: "Authentication is required", content: problemContent },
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
