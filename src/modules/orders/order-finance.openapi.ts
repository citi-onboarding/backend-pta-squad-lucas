import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  financeQueueSchema,
  forwardBodySchema,
  forwardResultSchema,
  rejectBodySchema,
  rejectResultSchema,
} from "./order-finance.schemas.js";
import { sendResultSchema } from "./order-send.schemas.js";
import { draftParamsSchema } from "./orders.schemas.js";

const security = [{ bearerAuth: [] }, { cookieAuth: [] }];

function problem(description: string) {
  return { description, content: problemContent };
}

function json<T>(description: string, schema: T) {
  return { description, content: { "application/json": { schema } } };
}

const financeOnly = {
  401: problem("Credentials are required"),
  403: problem("Finance role is required"),
  500: problem("Unexpected error"),
};

const decision = {
  ...financeOnly,
  404: problem("Order not found"),
  409: problem(
    "The order is not waiting for finance (order-not-awaiting-finance)",
  ),
};

openApiRegistry.registerPath({
  method: "post",
  path: "/api/v1/orders/{id}/forward",
  tags: ["Orders"],
  summary: "Forward a draft blocked for insufficient credit to finance",
  security,
  request: {
    params: draftParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: forwardBodySchema } },
    },
  },
  responses: {
    200: json("The order waits for finance", forwardResultSchema),
    400: problem("Invalid request"),
    401: problem("Seller or manager credentials are required"),
    403: problem("Seller or manager role is required"),
    404: problem("Order not found"),
    409: problem(
      "Not a draft blocked for insufficient credit (order-not-forwardable), " +
        "the draft changed (order-draft-changed), " +
        "or new ERP prices wait for confirmation (order-price-changed)",
    ),
    500: problem("Unexpected error"),
    503: problem(
      "The current ERP credit could not be checked (order-credit-unavailable)",
    ),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/finance-queue",
  tags: ["Orders"],
  summary: "List the orders waiting for a finance decision",
  security,
  responses: {
    200: json("Waiting orders, first forwarded first", financeQueueSchema),
    ...financeOnly,
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/api/v1/orders/{id}/approve",
  tags: ["Orders"],
  summary: "Approve an order above the limit and send it to the ERP",
  description:
    "The approval is recorded, then the order follows the regular submission. " +
    "The answer is the submission status, also when it did not reach the ERP.",
  security,
  request: { params: draftParamsSchema },
  responses: {
    200: json("The submission status of the order", sendResultSchema),
    ...decision,
  },
});

openApiRegistry.registerPath({
  method: "post",
  path: "/api/v1/orders/{id}/reject",
  tags: ["Orders"],
  summary: "Reject an order above the limit with a reason",
  security,
  request: {
    params: draftParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: rejectBodySchema } },
    },
  },
  responses: {
    200: json("The order was rejected", rejectResultSchema),
    400: problem("Invalid request"),
    ...decision,
  },
});
