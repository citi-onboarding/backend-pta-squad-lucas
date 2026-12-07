import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  churnContactParamsSchema,
  churnContactSchema,
  churnRiskListSchema,
  churnRiskQuerySchema,
} from "./churn-risk.schemas.js";

const base = {
  tags: ["Churn Risk"],
  security: [{ bearerAuth: [] }, { cookieAuth: [] }],
};
const errors = {
  400: { description: "The request is invalid", content: problemContent },
  401: { description: "Authentication is required", content: problemContent },
  403: {
    description: "This role cannot access churn risk",
    content: problemContent,
  },
};
const contactErrors = {
  ...errors,
  404: {
    description: "No eligible customer in the caller's scope",
    content: problemContent,
  },
};

openApiRegistry.registerPath({
  ...base,
  method: "get",
  path: "/api/v1/churn-risk",
  summary: "List customers at risk in the caller's portfolio scope",
  request: { query: churnRiskQuerySchema },
  responses: {
    ...errors,
    200: {
      description: "Ranked customers and available filters",
      content: { "application/json": { schema: churnRiskListSchema } },
    },
  },
});

openApiRegistry.registerPath({
  ...base,
  method: "post",
  path: "/api/v1/churn-risk/{customerCode}/contacted",
  summary: "Register outreach for the current risk calculation",
  request: { params: churnContactParamsSchema },
  responses: {
    ...contactErrors,
    200: {
      description: "Current contact and recorder",
      content: { "application/json": { schema: churnContactSchema } },
    },
  },
});

openApiRegistry.registerPath({
  ...base,
  method: "delete",
  path: "/api/v1/churn-risk/{customerCode}/contacted",
  summary: "Undo outreach for the current risk calculation",
  request: { params: churnContactParamsSchema },
  responses: {
    ...contactErrors,
    204: { description: "Current contact cleared" },
  },
});
