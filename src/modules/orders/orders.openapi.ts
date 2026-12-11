import { openApiRegistry } from "../../shared/http/openapi.js";
import { problemContent } from "../../shared/http/problem-openapi.js";
import {
  catalogProductSchema,
  createDraftBodySchema,
  creditCheckSchema,
  creditSourceQuerySchema,
  draftIdSchema,
  draftItemSchema,
  draftListSchema,
  draftOrderSchema,
  draftParamsSchema,
  draftSummarySchema,
  listDraftsQuerySchema,
  productListSchema,
  productSearchQuerySchema,
  replaceItemsBodySchema,
} from "./orders.schemas.js";
import "./order-finance.openapi.js";
import "./order-send.openapi.js";
import "./order-tracking.openapi.js";

openApiRegistry.register("DraftSummary", draftSummarySchema);
openApiRegistry.register("DraftItem", draftItemSchema);
openApiRegistry.register("DraftOrder", draftOrderSchema);
openApiRegistry.register("CatalogProduct", catalogProductSchema);

const security = [{ bearerAuth: [] }, { cookieAuth: [] }];

type ResponseSchema =
  | typeof creditCheckSchema
  | typeof draftIdSchema
  | typeof draftListSchema
  | typeof draftOrderSchema
  | typeof productListSchema;

function json(description: string, schema: ResponseSchema) {
  return { description, content: { "application/json": { schema } } };
}

function problem(description: string) {
  return { description, content: problemContent };
}

const common = {
  401: problem("Seller or manager credentials are required"),
  403: problem("Seller or manager role is required"),
  500: problem("Unexpected error"),
};

openApiRegistry.registerPath({
  method: "post",
  path: "/api/v1/orders",
  tags: ["Orders"],
  summary: "Start an order draft, or recover one on a retry",
  security,
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: createDraftBodySchema } },
    },
  },
  responses: {
    200: json("The draft of an earlier attempt", draftIdSchema),
    201: json("The new draft", draftIdSchema),
    400: problem("Invalid request"),
    ...common,
    404: problem("Customer not found"),
    409: problem("draft-id-conflict or customer-not-active"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders",
  tags: ["Orders"],
  summary: "List the accessible drafts of a customer, newest update first",
  security,
  request: { query: listDraftsQuerySchema },
  responses: {
    200: json("Order drafts", draftListSchema),
    400: problem("Invalid request"),
    ...common,
    404: problem("Customer not found"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/{id}",
  tags: ["Orders"],
  summary: "Read an order draft",
  security,
  request: { params: draftParamsSchema },
  responses: {
    200: json("The order draft", draftOrderSchema),
    400: problem("Invalid request"),
    ...common,
    404: problem("Order not found"),
    409: problem("order-not-editable"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/orders/{id}/credit-check",
  tags: ["Orders"],
  summary: "Check whether the credit of a draft allows sending it",
  security,
  request: { params: draftParamsSchema, query: creditSourceQuerySchema },
  responses: {
    200: json(
      "The decision from the synchronized data or the current ERP data",
      creditCheckSchema,
    ),
    400: problem("Invalid request"),
    ...common,
    404: problem("Order not found"),
    409: problem("order-not-editable"),
  },
});

openApiRegistry.registerPath({
  method: "put",
  path: "/api/v1/orders/{id}/items",
  tags: ["Orders"],
  summary: "Replace the items of an order draft",
  security,
  request: {
    params: draftParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: replaceItemsBodySchema } },
    },
  },
  responses: {
    200: json("The saved order draft", draftOrderSchema),
    400: problem(
      "Invalid request, invalid-draft-product or draft-amount-out-of-range",
    ),
    ...common,
    404: problem("Order not found"),
    409: problem("order-not-editable"),
  },
});

openApiRegistry.registerPath({
  method: "get",
  path: "/api/v1/products",
  tags: ["Products"],
  summary: "Search active products by ERP code or description",
  security,
  request: { query: productSearchQuerySchema },
  responses: {
    200: json(
      "Up to 20 active products ordered by ERP code",
      productListSchema,
    ),
    400: problem("Invalid request"),
    ...common,
  },
});
