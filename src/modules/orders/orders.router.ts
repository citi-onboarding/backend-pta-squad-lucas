import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import { sendSpreadsheet } from "../../shared/http/spreadsheet-response.js";
import { exportFileName } from "../../shared/spreadsheet/spreadsheet.js";
import { ordersSpreadsheet } from "./order-export.js";
import {
  orderExportQuerySchema,
  orderTrackingQuerySchema,
  trackedOrderListSchema,
  trackedOrderSchema,
} from "./order-tracking.schemas.js";
import type { OrderTrackingService } from "./order-tracking.service.js";
import {
  financeQueueSchema,
  forwardBodySchema,
  forwardResultSchema,
  rejectBodySchema,
  rejectResultSchema,
} from "./order-finance.schemas.js";
import type { OrderFinanceService } from "./order-finance.service.js";
import {
  createDraftBodySchema,
  creditCheckSchema,
  creditSourceQuerySchema,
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
import {
  PROBLEM_PREFIX,
  sendBodySchema,
  sendResultSchema,
} from "./order-send.schemas.js";
import type { OrderSendService } from "./order-send.service.js";
import "./orders.openapi.js";
import "./order-finance.openapi.js";

export interface ProductsRouterOptions {
  service: OrdersService;
  accessGuard: RequestHandler;
}

export interface OrdersRouterOptions extends ProductsRouterOptions {
  sendService: OrderSendService;
  trackingService: OrderTrackingService;
  financeService: OrderFinanceService;
  // Guards the finance decisions instead of the seller and manager guard.
  financeGuard: RequestHandler;
  // Read-only guard for tracked orders (SELLER, MANAGER, FINANCE); defaults to
  // accessGuard when omitted.
  trackingGuard?: RequestHandler;
  // Runs after the role guard on each send request; absent means no limit.
  sendLimiter?: RequestHandler;
}

// Answer of the send limiter when a user exceeds it.
export function sendRateLimited(): HttpProblem {
  return new HttpProblem(
    429,
    "Too Many Requests",
    "Too many send requests. Try again later.",
    `${PROBLEM_PREFIX}order-send-rate-limited`,
  );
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
  const {
    service,
    sendService,
    trackingService,
    financeService,
    accessGuard,
    financeGuard,
    trackingGuard,
    sendLimiter,
  } = options;
  const router = Router();
  const readGuard = trackingGuard ?? accessGuard;

  // Finance routes come before the seller and manager guard.
  router.get("/finance-queue", financeGuard, async (_request, response) => {
    const queue = await financeService.queue(getRequestIdentity(response));
    response.json(serialize(financeQueueSchema, queue));
  });

  router.post("/:id/approve", financeGuard, async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const result = await financeService.approve(
      getRequestIdentity(response),
      id,
    );
    response.json(serialize(sendResultSchema, result));
  });

  router.post("/:id/reject", financeGuard, async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const body = rejectBodySchema.parse(request.body);
    const result = await financeService.reject(
      getRequestIdentity(response),
      id,
      body,
    );
    response.json(serialize(rejectResultSchema, result));
  });

  // Before the "/:id" routes, which would read "mine" as an order ID, and
  // guarded separately so FINANCE can read orders without creating/editing.
  router.get("/mine", readGuard, async (request, response) => {
    const query = orderTrackingQuerySchema.parse(request.query);
    const page = await trackingService.list(
      getRequestIdentity(response),
      query,
    );
    response.json(serialize(trackedOrderListSchema, page));
  });

  // Before "/mine/:id", which would read "export" as an order ID.
  router.get("/mine/export", readGuard, async (request, response) => {
    const query = orderExportQuerySchema.parse(request.query);
    const result = await trackingService.exportList(
      getRequestIdentity(response),
      query,
    );
    const { orders } = serialize(trackedOrderListSchema, {
      orders: result.orders,
      nextCursor: null,
    });
    sendSpreadsheet(
      response,
      exportFileName("pedidos", result.generatedAt, result.truncated),
      await ordersSpreadsheet(orders, {
        generatedAt: result.generatedAt,
        truncated: result.truncated,
      }),
    );
  });

  router.get("/mine/:id", readGuard, async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const order = await trackingService.read(getRequestIdentity(response), id);
    response.json(serialize(trackedOrderSchema, order));
  });

  router.use(accessGuard);

  router.post("/:id/forward", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const body = forwardBodySchema.parse(request.body);
    const result = await financeService.forward(
      getRequestIdentity(response),
      id,
      body,
    );
    response.json(serialize(forwardResultSchema, result));
  });

  const limited = sendLimiter ? [sendLimiter] : [];
  router.post("/:id/send", ...limited, async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const body = sendBodySchema.parse(request.body);
    const result = await sendService.send(
      getRequestIdentity(response),
      id,
      body,
    );
    response.json(serialize(sendResultSchema, result));
  });

  router.get("/:id/send", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const result = await sendService.readStatus(
      getRequestIdentity(response),
      id,
    );
    response.json(serialize(sendResultSchema, result));
  });

  router.post("/", async (request, response) => {
    const { draftId, customerId } = createDraftBodySchema.parse(request.body);
    const outcome = await service.createDraft(
      getRequestIdentity(response),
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
      getRequestIdentity(response),
      customerId,
    );
    response.json(serialize(draftListSchema, { orders }));
  });

  router.get("/:id", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const order = await service.readDraft(getRequestIdentity(response), id);
    response.json(serialize(draftOrderSchema, order));
  });

  router.get("/:id/credit-check", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const { source } = creditSourceQuerySchema.parse(request.query);
    const check = await service.checkDraftCredit(
      getRequestIdentity(response),
      id,
      source,
    );
    response.json(serialize(creditCheckSchema, check));
  });

  router.put("/:id/items", async (request, response) => {
    const { id } = draftParamsSchema.parse(request.params);
    const { items } = replaceItemsBodySchema.parse(request.body);
    const order = await service.replaceItems(
      getRequestIdentity(response),
      id,
      items,
    );
    response.json(serialize(draftOrderSchema, order));
  });

  return router;
}

export function createProductsRouter(
  options: ProductsRouterOptions,
): ExpressRouter {
  const { service, accessGuard } = options;
  const router = Router();

  router.use(accessGuard);

  router.get("/", async (request, response) => {
    const { q } = productSearchQuerySchema.parse(request.query);
    const products = await service.searchProducts(q);
    response.json(serialize(productListSchema, { products }));
  });

  return router;
}
