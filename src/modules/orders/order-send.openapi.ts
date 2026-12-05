import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  sendBodySchema,
  sendConflictSchema,
  sendRateLimitedSchema,
  sendResultSchema,
  sendUnavailableSchema,
} from "./order-send.schemas.js";
import { draftParamsSchema } from "./orders.schemas.js";

const security = [{ bearerAuth: [] }, { cookieAuth: [] }];
const path = "/api/v1/orders/{id}/send";

function problem(description: string) {
  return { description, content: problemContent };
}

const common = {
  400: problem("Invalid request"),
  401: problem("Seller or manager credentials are required"),
  403: problem("Seller or manager role is required"),
  404: problem("Order not found"),
  500: problem("Unexpected error"),
};

const result = {
  description: "The submission status of the order",
  content: { "application/json": { schema: sendResultSchema } },
};

openApiRegistry.registerPath({
  method: "post",
  path,
  tags: ["Orders"],
  summary: "Send an order to the ERP, or recover an earlier attempt",
  description:
    "A draft requires draftRevision and, when a price review is pending, " +
    "priceConfirmationId. Recovery of an order that left DRAFT sends {}.",
  security,
  request: {
    params: draftParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: sendBodySchema } },
    },
  },
  responses: {
    200: result,
    ...common,
    409: {
      description: "The order cannot be sent as it is",
      content: { "application/problem+json": { schema: sendConflictSchema } },
    },
    429: {
      description: "Too many send requests by this user",
      content: {
        "application/problem+json": { schema: sendRateLimitedSchema },
      },
    },
    503: {
      description: "Verification unavailable or outcome uncertain",
      content: {
        "application/problem+json": { schema: sendUnavailableSchema },
      },
    },
  },
});

openApiRegistry.registerPath({
  method: "get",
  path,
  tags: ["Orders"],
  summary: "Read the submission status and history of an order",
  security,
  request: { params: draftParamsSchema },
  responses: { 200: result, ...common },
});
