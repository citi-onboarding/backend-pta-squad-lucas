import { Router } from "express";
import type { RequestHandler, Router as ExpressRouter } from "express";
import type { ZodType } from "zod";

import { HttpProblem } from "../../shared/http/problem.js";
import { getRequestIdentity } from "../../shared/http/request-identity.js";
import { sendSpreadsheet } from "../../shared/http/spreadsheet-response.js";
import { exportFileName } from "../../shared/spreadsheet/spreadsheet.js";
import {
  customerCardSchema,
  customerParamsSchema,
  customerSearchQuerySchema,
  customerSearchResultSchema,
} from "./customers.schemas.js";
import type { CustomerRefreshService } from "./customer-refresh.service.js";
import { customersSpreadsheet } from "./customers.export.js";
import type { CustomersService } from "./customers.service.js";
import "./customers.openapi.js";

export interface CustomersRouterOptions {
  service: CustomersService;
  refreshService: Pick<CustomerRefreshService, "refresh">;
  accessGuard: RequestHandler;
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

export function createCustomersRouter(
  options: CustomersRouterOptions,
): ExpressRouter {
  const { service, refreshService, accessGuard } = options;
  const router = Router();

  router.use(accessGuard);

  router.get("/", async (request, response) => {
    const { q } = customerSearchQuerySchema.parse(request.query);
    const customers = await service.search(getRequestIdentity(response), q);
    response.json(serialize(customerSearchResultSchema, { customers }));
  });

  // Before "/:id", which would read "export" as a customer ID.
  router.get("/export", async (request, response) => {
    const { q } = customerSearchQuerySchema.parse(request.query);
    const result = await service.exportList(getRequestIdentity(response), q);
    const { customers } = serialize(customerSearchResultSchema, {
      customers: result.customers,
    });
    sendSpreadsheet(
      response,
      exportFileName("clientes", result.generatedAt, result.truncated),
      await customersSpreadsheet(customers, {
        generatedAt: result.generatedAt,
        query: q,
        truncated: result.truncated,
      }),
    );
  });

  router.get("/:id", async (request, response) => {
    const { id } = customerParamsSchema.parse(request.params);
    const card = await service.readCard(getRequestIdentity(response), id);
    response.json(serialize(customerCardSchema, card));
  });

  // No body: only the server calls the ERP (RN-14).
  router.post("/:id/refresh", async (request, response) => {
    const { id } = customerParamsSchema.parse(request.params);
    const card = await refreshService.refresh(getRequestIdentity(response), id);
    response.json(serialize(customerCardSchema, card));
  });

  return router;
}
