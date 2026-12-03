import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import {
  createDraftBodySchema,
  draftIdSchema,
  draftListSchema,
  draftOrderSchema,
  draftParamsSchema,
  listDraftsQuerySchema,
  productListSchema,
  productSearchQuerySchema,
  replaceItemsBodySchema,
} from "./orders.schemas.js";
import type { OrdersService } from "./orders.service.js";
import "./orders.openapi.js";

export interface OrdersRouterOptions {
  service: OrdersService;
  sellerGuard: RequestHandler;
}

// A response that breaks its own contract is a server bug: answer 500 and leak
// nothing.
function serialize<T>(schema: ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpProblem(
      500,
      "Internal Server Error",
      "An unexpected error occurred.",
    );
  }
  return parsed.data;
}

export function createOrdersRouter(
  options: OrdersRouterOptions,
): ExpressRouter {
  const { service, sellerGuard } = options;
  const router = Router();

  router.use(sellerGuard);

  router.post("/", async (request, response) => {
    const { draftId, customerId } = createDraftBodySchema.parse(request.body);
    const outcome = await service.createDraft(
      getRequestIdentity(response).id,
      draftId,
      customerId,
    );
    response
      .status(outcome === "created" ? 201 : 200)
      .json(serialize(draftIdSchema, { id: draftId }));
  });

  router.get("/", async (request, response) => {
    const { customerId } = listDraftsQuerySchema.parse(request.query);
    const orders = await service.listDrafts(
      getRequestIdentity(response).id,
      customerId,
    );
    response.json(serialize(draftListSchema, { orders }));
  });

  router.get("/:id", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const order = await service.readDraft(getRequestIdentity(response).id, id);
    response.json(serialize(draftOrderSchema, order));
  });

  router.put("/:id/items", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const { items } = replaceItemsBodySchema.parse(request.body);
    const order = await service.replaceItems(
      getRequestIdentity(response).id,
      id,
      items,
    );
    response.json(serialize(draftOrderSchema, order));
  });

  return router;
}

export function createProductsRouter(
  options: OrdersRouterOptions,
): ExpressRouter {
  const { service, sellerGuard } = options;
  const router = Router();

  router.use(sellerGuard);

  router.get("/", async (request, response) => {
    const { q } = productSearchQuerySchema.parse(request.query);
    const products = await service.searchProducts(q);
    response.json(serialize(productListSchema, { products }));
  });

  return router;
}
